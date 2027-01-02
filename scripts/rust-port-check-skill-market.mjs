#!/usr/bin/env node
// Exercise Bun's revision authority only. Requires mso-fixture-home, no live catalog.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { device, send } from "./lib/rust-port-shadow.mjs";

const fixture = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
const scratch = dirname(fixture.home);
const root = join(fixture.home, "market");
const audit = join(fixture.home, "events");
const market = join(scratch, "skill-market");
const catalog = join(market, "catalog.json");
const script = join(scratch, "scripts");
const body = "---\nname: sample\n---\nSynthetic fixture only.\n";
const hash = data => createHash("sha256").update(data).digest("hex");
const entry = { id: "sample", file: "sample.md", sourceRef: "fixture", sourceVersion: "1", sha256: hash(body) };
const raw = JSON.stringify({ version: 1, skills: [entry] });
const stale = { error: "Skill revision changed; refresh before retrying" };

try {
  mkdirSync(market);
  mkdirSync(script);
  writeFileSync(catalog, raw);
  writeFileSync(join(market, entry.file), body);
  // Publish a whitespace-only catalog change between the list CLI and the
  // server's bounded read on demand. No sleeps or modifications to repo files.
  copyFileSync("scripts/skill-market.mjs", join(script, "reference.mjs"));
  writeFileSync(join(script, "skill-market.mjs"), `
    import { existsSync, renameSync } from "node:fs";
    await import("./reference.mjs");
    if (process.argv[2] === "list" && existsSync("skill-market/next.json"))
      renameSync("skill-market/next.json", "skill-market/catalog.json");
  `);
  const { port } = await fixture.start(true, { MSO_SKILL_INSTALL_ROOT: root, OS_AUDIT_LOG: audit });
  async function request(id, revision) {
    const headers = { ...(id ? signed(id) : {}), Origin: "https://mso.example.com", "Content-Type": "application/json" };
    const post = revision === undefined ? {} : {
      method: "POST", body: JSON.stringify({ action: "install", id: entry.id, revision }),
    };
    const r = await send(port, "/api/v1/skill-market", { headers, ...post });
    assert.equal(r.headers["cache-control"], "no-store, private");
    assert.equal(r.headers["x-content-type-options"], "nosniff");
    return [r.status, JSON.parse(r.body)];
  }
  for (const id of [0, 2, 3, 4]) {
    for (const revision of [undefined, "0".repeat(64)]) {
      assert.deepEqual(await request(id, revision), [403, { error: "owner_required" }]);
    }
  }
  assert(!existsSync(root) && !existsSync(audit));
  const [status, before] = await request(1);
  assert.equal(status, 200);
  assert.equal(statSync(root).mode & 0o777, 0o700);
  const initial = before.skills[0];
  assert.equal(initial.revision, hash(JSON.stringify(["sample", "1", hash(raw), "not-installed", "absent"])));
  assert(!existsSync(audit));
  writeFileSync(join(market, "next.json"), raw + "\n");
  assert.deepEqual(await request(1, initial.revision), [400, stale]);
  assert.deepEqual(readdirSync(root), []);
  const [code, fresh] = await request(1);
  assert.equal(code, 200);
  const current = fresh.skills[0];
  assert.notEqual(current.revision, initial.revision);
  assert.deepEqual(fresh, { ...before, skills: [{ ...initial, revision: current.revision }] });
  const attempts = await Promise.all([request(1, current.revision), request(1, current.revision)]);
  const [success, duplicate] = attempts.sort(([a], [b]) => a - b);
  assert.deepEqual(duplicate, [400, stale]);
  assert.equal(success[0], 200);
  assert.equal(success[1].skills[0].state, "installed");
  assert.deepEqual(await request(1), success);
  assert.deepEqual(readdirSync(root), [entry.id]);
  assert.equal(readFileSync(join(root, entry.id, "SKILL.md"), "utf8"), body);
  const events = readFileSync(audit, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(events.map(e => e.ok).sort(), [false, false, true]);
  for (const e of events) {
    assert.deepEqual([e.action, e.actor, e.target], ["fs.write", device(1), entry.id]);
    assert.deepEqual(e.meta, e.ok ? { via: "skill-market", operation: "install" } : { via: "skill-market" });
  }
  console.log("Skill Market Bun: 8 denials, 3 reads, 1 stale catalog, 2 competing installs, 3 audit events");
} finally {
  await fixture.close();
}
