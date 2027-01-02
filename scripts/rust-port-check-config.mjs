#!/usr/bin/env node
// Evidence for keeping config with its existing revision authority. No provider
// requests, real credential values, config mutations via HTTP or logged payloads.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { send } from "./lib/rust-port-shadow.mjs";

const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
const path = "/api/config";
const key = "fixture-only-not-a-provider-key";
const environment = "synthetic-environment-only";
const file = join(f.home, ".mso/config.json");
const settings = { ANTHROPIC_API_KEY: environment };

async function read(port) {
  const response = await send(port, path, { headers: signed(1) });
  assert.equal(response.status, 200);
  assert.ok(!response.body.includes(key) && !response.body.includes(environment));
  const value = JSON.parse(response.body);
  const stored = value.providers.find(p => p.id === "openai");
  const env = value.providers.find(p => p.id === "anthropic");
  assert.equal(value.apiKeyMasked, key.slice(0, 6) + "…" + key.slice(-4));
  assert.equal(stored.masked, value.apiKeyMasked);
  assert.ok(env?.hasKey && env.masked === "");
  assert.equal(stored.alfa.status, "unverified");
  assert.ok(typeof stored.alfa.revision === "string" && stored.alfa.revision.length > 0);
  return stored.alfa.revision;
}

try {
  writeFileSync(file, JSON.stringify({ provider: "openai", keys: { openai: key } }), { mode: 0o600 });
  const a = await f.start(true, settings);
  const b = await f.start(true, settings);
  const before = snapshot(f.home);
  for (const headers of [{}, signed(2), signed(3)]) {
    const r = await send(a.port, path, { headers });
    assert.equal(r.status, 401);
    assert.equal(JSON.parse(r.body).error, "Unauthorized");
  }
  const revision = await read(a.port);
  assert.ok(revision === await read(a.port));
  assert.ok(revision !== await read(b.port));
  assert.deepEqual(snapshot(f.home), before);
  writeFileSync(file, "{");
  assert.equal((await send(a.port, path, { headers: signed(1) })).status, 503);
  console.log("Config held: owner masking, env fallback, 401/503 verified. Same process stable, second process different.");
} finally {
  await f.close();
}
