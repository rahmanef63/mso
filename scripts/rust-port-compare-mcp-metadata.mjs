#!/usr/bin/env node
// Compare only the public metadata document. No registration, token or provider requests.
// Build mso-server (including mso-fixture-home) in rust-shell first.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, freePort, ready, send } from "./lib/rust-port-shadow.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const bin = name => join(root, "rust-shell/target/debug", name);
const path = "/api/integrations/mcp/client-metadata";
const scratch = mkdtempSync(join(tmpdir(), "mso-public-client-"));
const home = join(scratch, "home");
const cases = [
  [path, {}],
  [path + "?client_id=ignored", { headers: { "X-Forwarded-Host": "ignore.example.org", Host: "ignore.example.org" } }],
  [path + "/", {}],
  [path, { method: "HEAD" }],
  [path, { method: "POST" }],
  [path, { method: "POST", headers: { "Sec-Fetch-Site": "same-origin" } }],
  [path, { method: "POST", headers: { Origin: "https://other.example.org", "Sec-Fetch-Site": "cross-site", Cookie: "example=1" } }],
];
const fields = ["content-type", "cache-control", "x-content-type-options", "allow"];
async function probe(origin, native) {
  const port = await freePort();
  const env = { PATH: process.env.PATH, HOME: home, NODE_ENV: "production", OS_PUBLIC_ORIGIN: origin, OS_SESSION_SECRET: SECRET };
  const child = native
    ? spawn(bin("mso-server"), [], { cwd: root, env: { ...env, MSO_SERVER_PORT: String(port) }, stdio: "ignore" })
    : spawn("bun", ["scripts/server.mjs", "--hostname", "127.0.0.1", "--port", String(port)], { cwd: root, env, stdio: "ignore" });
  try {
    await ready(port, "/api/health");
    const replies = [];
    for (const [target, opts] of cases) {
      const { status, headers, body } = await send(port, target, opts);
      if (native && (opts.method || "GET") === "GET") assert.equal(headers["x-mso-native-handler"], "mcp_client_metadata");
      replies.push({ status, body, headers: Object.fromEntries(fields.map(k => [k, headers[k] ?? null])) });
    }
    return replies;
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill("SIGTERM");
      await exit;
    }
  }
}
try {
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  for (const origin of ["https://MSO.example.test:443/", "https://bücher.example:8443", "", "http://example.test", "https://example.test/path", "https://example.test/?q=1"]) {
    const baseline = await probe(origin, false);
    if (process.argv.includes("--baseline")) console.log(JSON.stringify({ origin, baseline }));
    else {
      const actual = await probe(origin, true); // Bun has already exited.
      assert.deepEqual(actual, baseline, origin || "unset");
      // Keep the reviewed headers and a digest per case so an archived Bun response
      // can be checked later without having to start either runtime.
      const receipts = actual.map(({ status, body, headers }, index) => ({
        index, method: cases[index][1].method ?? "GET", target: cases[index][0], status,
        bodySha256: createHash("sha256").update(body, "utf8").digest("hex"),
        headers,
      }));
      console.log(JSON.stringify({ origin, count: actual.length, statuses: actual.map(r => r.status), receipts }));
    }
  }
} finally { rmSync(scratch, { recursive: true, force: true }); }
