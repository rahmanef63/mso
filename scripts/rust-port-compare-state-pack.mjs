#!/usr/bin/env node
// Differential comparison for the two standalone owner state reads:
// GET /api/v1/channels and GET /api/v1/integrations/composio/session.
// Synthetic stores only. Bun records first, then stops; mso-server must match
// byte for byte with Bun offline. JEV remains in Bun; see the progress note.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shadowHome } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { send } from "./lib/rust-port-shadow.mjs";
import { basicStates } from "./lib/rust-port-state-pack-cases-basic.mjs";
import { infraStates } from "./lib/rust-port-state-pack-cases-infra.mjs";
import { aliasStates } from "./lib/rust-port-state-pack-cases-alias.mjs";
import { runStatePackTrap } from "./lib/rust-port-state-pack-trap.mjs";
import {
  CHANNELS, COMPOSIO, normalizeReply, owner, sameOrigin, secrets,
} from "./lib/rust-port-state-pack-fixtures.mjs";

const states = [...basicStates(), ...infraStates(), ...aliasStates()];
const markerFor = target => target.includes(COMPOSIO) ? "composio_session" : "channels";

let comparisons = 0;
async function runStates(home, port, native) {
  const output = [];
  for (const state of states) {
    state.setup(home);
    const before = snapshot(home);
    const replies = [];
    for (const [method, target, headers, expected] of state.requests) {
      const r = await send(port, target, { method, headers });
      const where = state.name + " " + method + " " + target;
      assert.deepEqual(snapshot(home), before, where + " changed home");
      assert.equal(r.headers["x-mso-native-handler"], native ? markerFor(target) : undefined, where);
      if (expected !== null) assert.equal(r.status, expected, where);
      if (r.status === 200) {
        for (const secret of secrets) assert.ok(!r.body.includes(secret), state.name + " leaked secret");
      }
      replies.push(normalizeReply(r));
      comparisons++;
    }
    output.push({ name: state.name, replies });
  }
  return output;
}

async function runUnported(port) {
  const sessionCookie = owner.Cookie.replace("__Host-session=", "session=");
  for (const path of [CHANNELS, COMPOSIO]) {
    for (const headers of [{ ...owner, ...sameOrigin }, owner, { Cookie: sessionCookie }]) {
      const r = await send(port, path, { method: "POST", headers });
      assert.equal(r.status, 404, "POST " + path);
      assert.equal(r.headers["x-mso-native-handler"], undefined);
      assert.deepEqual(JSON.parse(r.body), { error: "not_ported", path, owner: "bun" });
    }
    const extra = await send(port, path + "/extra", { headers: owner });
    assert.equal(extra.status, 404);
    assert.equal(JSON.parse(extra.body).error, "not_ported");
    assert.equal(extra.headers["x-mso-native-handler"], undefined);
  }
}

const auditDir = mkdtempSync(join(tmpdir(), "mso-state-pack-audit-"));
const auditLog = join(auditDir, "events");
try {
  const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", OS_AUDIT_LOG: auditLog });
  try {
    const bun = await f.start(true);
    const expected = await runStates(f.home, bun.port, false);
    await f.stop(bun.child);
    const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
    const actual = await runStates(f.home, rust.port, true);
    assert.deepEqual(actual, expected);
    await runUnported(rust.port);
    console.log("Standalone parity matched", comparisons, "requests across", states.length, "store states");
  } finally {
    await f.close();
  }
  await runStatePackTrap(auditLog);
} finally {
  rmSync(auditDir, { recursive: true, force: true });
}
