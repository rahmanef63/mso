import assert from "node:assert/strict";
import fc from "fast-check";
import { it } from "vitest";
import { rankCandidates, restrictToReads } from "./intent";
import { guidePlan } from "./guide-plan";
import type { SkillInfo } from "./catalog";
import { createVectorIndex } from "./search-index";
import { scoringPartition } from "@/lib/mcp/skill-routing";

const opts = { seed: 52402, numRuns: 150 };
const unit = fc.integer({ min: 0, max: 100 }).map(n => n / 100);
const fixture = (id: string): SkillInfo => ({
  id, name: id, trust: "official", source: "mso", path: "/fixture/" + id, description: id,
  contract: { version: 1, context: { mode: "read", target: "test" },
    routing: { use_when: ["testing"], do_not_use_when: ["production"] }, lifecycle: { verify: ["check-" + id] } },
});

it("exact authorized IDs win regardless of semantic scores, array order or recipe quality", () => {
  fc.assert(fc.property(fc.array(unit, { minLength: 1, maxLength: 25 }), fc.nat(), (scores, n) => {
    const hits = scores.map((score, i) => ({ kind: "tool", id: "tool_" + i, score }));
    const target = hits[n % hits.length];
    const mixed = [...hits, { kind: "recipe", id: target.id, score: 1 }];
    const a = rankCandidates(mixed, target.id, false);
    assert.deepEqual(a.selection, { status: "exact", id: target.id, kind: "tool" });
    assert.deepEqual(a, rankCandidates(mixed.reverse(), target.id, false));
    assert.equal(a.ranked[0], target);
    const conflict = [...hits, { kind: "skill", id: target.id, score: 1 }];
    assert.equal(rankCandidates(conflict, target.id, false).selection.status, "ambiguous");
  }), opts);
});

it("never assigns aliases to untrusted skills or guesses a deployment target", () => {
  fc.assert(fc.property(unit, unit, (a, b) => {
    const hits = [{ kind: "skill", trust: "official", id: "mso-agent-bootstrap", score: a },
      { kind: "skill", trust: "untrusted", id: "bootstrap", score: b }];
    assert.equal(rankCandidates(hits, "bootstrap", false).selection.status, "alias");
    assert.equal(rankCandidates(hits, "deploy", false).selection.status, "ambiguous");
    assert.notEqual(rankCandidates(hits.slice(1), "bootstrap", false).selection.status, "exact");
    assert.equal(rankCandidates(hits, "bootstrap", true).selection.status, "read-only");
  }), opts);
});

it("keeps Indonesian and English negations conservative across punctuation and casing", () => {
  assert.equal(restrictToReads("deploy with no production downtime"), false);
  assert.equal(restrictToReads("rilis tanpa downtime"), false);
  const prefix = fc.constantFrom("jangan", "tanpa", "tidak boleh", "do NOT", "don't", "never", "read only", "hanya cek");
  const action = fc.constantFrom("deploy", "restart", "hapus", "delete", "change DNS", "ubah izin");
  fc.assert(fc.property(prefix, action, fc.constantFrom(" ", "...", "\n", " / "), (p, a, space) => {
    assert.equal(restrictToReads(p + space + a), true);
  }), opts);
});

it("topologically orders each verified dependency once and rejects cycles and untrusted prerequisites", () => {
  fc.assert(fc.property(fc.integer({ min: 2, max: 24 }), fc.nat(), (n, k) => {
    const rows = Array.from({ length: n }, (_, i) => fixture(String(i)));
    const graph = new Map(rows.map(({ id }, i) => [id, i ? [String(i - 1), String(k % i)] : []]));
    const last = String(n - 1);
    assert.deepEqual(guidePlan(last, rows, graph), rows.map(({ id }) => ({ id, checks: ["check-" + id] })));
    assert.equal(guidePlan(last, rows.slice(1), graph), undefined);
    assert.equal(guidePlan(last, [{ ...rows[0], trust: "untrusted" }, ...rows.slice(1)], graph), undefined);
    graph.set("0", [last]);
    assert.equal(guidePlan(last, rows, graph), undefined);
  }), opts);
});

it("invalidates vectors on account, project, visibility, document, identity, TTL and eviction", () => {
  fc.assert(fc.property(fc.string({ maxLength: 70 }), fc.string({ minLength: 1, maxLength: 25 }), (body, user) => {
    let now = 0;
    const index = createVectorIndex(8, () => now);
    const ctx = { actor: user, scope: "read" as const, allowedTools: ["skills_search"] };
    const base = scoringPartition(ctx, "demo"), first = index(base, "guide", body);
    assert.equal(first, index(base, "guide", body));
    for (const key of [scoringPartition({ ...ctx, actor: user + "2" }, "demo"),
      scoringPartition({ ...ctx, allowedTools: [] }, "demo"), scoringPartition(ctx, "another")]) {
      assert.notEqual(index(key, "guide", body), first);
    }
    assert.notEqual(index(base, "guide", body + "!"), first);
    assert.notEqual(index(base, "other", body), first);
    now += 30_000;
    const expired = index(base, "guide", body);
    assert.notEqual(expired, first);
    for (let i = 0; i < 9; i++) index(base, "key" + i, body);
    assert.notEqual(index(base, "guide", body), expired);
  }), opts);
});
