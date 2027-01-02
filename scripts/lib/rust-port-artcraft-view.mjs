// Memory-aware response comparison for the ArtCraft read group.
import assert from "node:assert/strict";
import {
  FIELDS, DYNAMIC_MEMORY, MEMORY_KEYS, CATALOG, JOBS, snapshot, newHome,
  startServer, stop, request, readNoFollow,
} from "./rust-port-artcraft-harness.mjs";
import { freePort } from "./rust-port-shadow.mjs";
import { writeFileSync } from "node:fs";

export function validateMemory(memory) {
  const keys = Object.keys(memory);
  assert.ok(keys.length === MEMORY_KEYS.length ||
    (keys.length === MEMORY_KEYS.length + 1 && keys.at(-1) === "blockReason"),
  "memory keys and order: " + keys.join(","));
  assert.deepEqual(keys.slice(0, MEMORY_KEYS.length), MEMORY_KEYS, "memory key order");
  assert.match(memory.timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(typeof memory.hostAvailableMiB, "number");
  assert.equal(typeof memory.msoBaselineRssMiB, "number");
  assert.ok(memory.cgroupCurrentMiB === null || typeof memory.cgroupCurrentMiB === "number");
  assert.ok(memory.cgroupHeadroomMiB === null || typeof memory.cgroupHeadroomMiB === "number");
  for (const key of ["combinedCapMiB", "workerMaxCapMiB", "hostTotalMiB", "osReserveMiB",
    "cgroupMaxMiB", "availableWorkerMiB", "hardLimitAvailable", "idleArtcraftPids",
    "admissible", "hardLimitMechanism"]) {
    assert.ok(key in memory, "memory field " + key);
  }
}

export function view(reply) {
  const headers = Object.fromEntries(FIELDS.map(k => [k, reply.headers[k] ?? null]));
  if ((headers["content-type"] ?? "").includes("application/json")) headers["content-length"] = null;
  const text = Buffer.from(reply.body, "base64").toString("utf8");
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = undefined; }
  if (parsed && typeof parsed === "object" && parsed.memory && typeof parsed.memory === "object") {
    validateMemory(parsed.memory);
    for (const key of DYNAMIC_MEMORY) parsed.memory[key] = "<dynamic>";
    return { ...reply, headers, body: JSON.stringify(parsed) };
  }
  return { ...reply, headers, body: reply.body };
}

export const results = { variants: 0, cases: 0, commands: 0 };
export async function compare({ setup, hardLimit = false, extraEnv = {}, cases, checkCommands = true, unported = [] }) {
  const f = newHome();
  try {
    if (setup) setup(f);
    const expected = [];
    const portBun = await freePort();
    const bun = await startServer("bun", f, portBun, hardLimit, extraEnv);
    const before = snapshot(f.home);
    for (const [name, probe, expectedStatus] of cases) {
      const reply = view(await request(portBun, probe));
      if (expectedStatus !== undefined) assert.equal(reply.status, expectedStatus, "Bun " + name);
      assert.equal(reply.handler, null, "Bun handler " + name);
      if (probe[0] === "HEAD") assert.equal(reply.body, "", "Bun HEAD " + name);
      expected.push({ name, reply });
    }
    await stop(bun);
    assert.deepEqual(snapshot(f.home), before, "Bun changed the fixture home");

    writeFileSync(f.log, "", { mode: 0o600 });
    const portRust = await freePort();
    const rust = await startServer("rust", f, portRust, hardLimit, extraEnv);
    const beforeRust = snapshot(f.home);
    for (const [index, [name, probe]] of cases.entries()) {
      const reply = view(await request(portRust, probe));
      assert.equal(reply.handler, "artcraft", "native marker " + name);
      if (probe[0] === "HEAD") assert.equal(reply.body, "", "Rust HEAD " + name);
      const base = expected[index].reply;
      assert.deepEqual({ ...reply, handler: base.handler }, base, name);
    }
    for (const [name, target, method, headers] of unported) {
      const reply = await request(portRust, [method, target, headers]);
      assert.equal(reply.status, 404, "unported " + name);
      assert.equal(reply.handler, null, "unported marker " + name);
      assert.equal(JSON.parse(Buffer.from(reply.body, "base64").toString()).error, "not_ported", name);
    }
    await stop(rust);
    assert.deepEqual(snapshot(f.home), beforeRust, "Rust changed the fixture home");
    if (checkCommands) {
      const calls = readNoFollow(f.log).toString("utf8").trim().split("\n").filter(Boolean);
      assert.ok(!calls.includes("inherited"), "Rust passed the session secret to a probe command");
      for (const call of calls) {
        assert.match(call, /^(ps -eo pid,(comm|rss,args)|systemd-run --user --scope -p MemoryMax=64M true)$/, call);
      }
      if (cases.some(([, probe]) => probe[1].startsWith(CATALOG) || probe[1].startsWith(JOBS))
        && calls.some(c => c.startsWith("systemd-run"))) {
        assert.equal(calls.filter(c => c.startsWith("systemd-run")).length, 1);
      }
      results.commands += calls.length;
    }
    results.variants += 1;
    results.cases += cases.length + unported.length;
  } finally {
    f.close();
  }
}
