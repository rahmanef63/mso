import assert from "node:assert/strict";
import * as fc from "fast-check";
import { it } from "vitest";
import { catalogSkillsDetailed, decodeSkillCursor, encodeSkillCursor, resolveSkill, SKILL_SCAN_LIMITS, type SkillInfo } from "./catalog";
import { checkedSkillCursor } from "./catalog-cursor";
import { skillPage } from "./catalog-page";
import { v3Ok } from "@/lib/capabilities/response";
import { DEFAULT_CAPABILITY_RESULT_BYTES } from "@/lib/capabilities/result-budget";

const opts = { seed: 52401, numRuns: 100 };
const scan = { truncated: false, truncationReasons: [], scannedProjects: 0, scannedRoots: 0 };
const root = "/nonexistent-mso-skill-test-root";
const project = (i: number) => ({ id: i + "/demo", rootId: String(i), name: "demo", path: root + "/" + i });
const row = (i: number, description: string): SkillInfo => ({
  id: project(i).id + "/deploy", project: project(i), name: "deploy", description,
  path: project(i).path + "/deploy", source: "project", trust: "untrusted",
});

it("consumes sparse project windows once, including runs of empty projects", async () => {
  await fc.assert(fc.property(fc.integer({ min: 0, max: 400 }), async n => {
    const projects = Array.from({ length: n }, (_, i) => project(i));
    const pages = Math.max(1, Math.ceil(n / SKILL_SCAN_LIMITS.maxProjects));
    let cursor: string | undefined, consumed = 0;
    for (let i = 0; i < pages; i++) {
      const { scan: report } = await catalogSkillsDetailed({ appDir: root, homeDir: root, projects, cursor });
      consumed += report.scannedProjects;
      assert.equal(report.truncated, i < pages - 1);
      const next = report.continuation?.cursor;
      if (next) {
        assert.notEqual(cursor, next);
        assert.equal(decodeSkillCursor(next)?.projectOffset, consumed);
      }
      cursor = next;
    }
    assert.equal(consumed, n);
    assert.equal(cursor, undefined);
  }), { ...opts, numRuns: 12, examples: [0, 59, 60, 61, 119, 120, 121, 150, 400].map(n => [n] as [number]) });
}, 60_000);

it("round-trips host continuation plus large offsets and rejects damaged tokens", async () => {
  await fc.assert(fc.property(fc.nat(100_000), fc.string({ maxLength: 90 }), (projectOffset, projectCursor) => {
    const position = { projectOffset, projectCursor, doneRoots: [root] };
    const encoded = encodeSkillCursor(position);
    assert.deepEqual(decodeSkillCursor(encoded), position);
    assert.equal(checkedSkillCursor(encoded), encoded);
    assert.equal(decodeSkillCursor(encoded + "x"), undefined);
    assert.throws(() => checkedSkillCursor(encoded + "x"), /expired skill cursor/);
  }), opts);
});

it("returns each row once within the wire byte cap, including multibyte and control strings", async () => {
  const chars = fc.constantFrom("x", "漢", "🙂", "\n", "\u0000", '"');
  await fc.assert(fc.property(fc.nat(95), fc.integer({ min: 1, max: 100 }), chars, fc.nat(1010), (count, limit, c, len) => {
    const rows = Array.from({ length: count }, (_, i) => row(i, c.repeat(len)));
    if (count) rows[0].provenance = { registry: "a".repeat(40_000) };
    const result: string[] = [];
    let offset = 0;
    do {
      const page = skillPage(rows, scan, offset, limit);
      assert.ok(Buffer.byteLength(JSON.stringify(page)) <= DEFAULT_CAPABILITY_RESULT_BYTES);
      assert.ok(Buffer.byteLength(JSON.stringify(v3Ok("list", page, { duration_ms: 4000 }))) <= DEFAULT_CAPABILITY_RESULT_BYTES);
      assert.ok(page.skills.length <= limit);
      assert.ok(page.skills.every(s => !s.instructionsReadable));
      result.push(...page.skills.map(s => s.id));
      if (!page.hasMore) break;
      assert.ok(page.nextOffset && page.nextOffset > offset);
      offset = page.nextOffset;
    } while (offset < count);
    assert.deepEqual(result, rows.map(r => r.id));
  }), opts);
});

it("cannot select by a shared bare name across project roots", async () => {
  await fc.assert(fc.property(fc.uniqueArray(fc.nat(), { minLength: 2, maxLength: 20 }), keys => {
    const rows = keys.map(k => row(k, ""));
    assert.deepEqual(resolveSkill(rows, "demo/deploy").ambiguous, rows.map(r => r.id));
    for (const candidate of rows) assert.equal(resolveSkill(rows, candidate.id).skill, candidate);
  }), opts);
});
