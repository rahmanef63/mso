#!/usr/bin/env node
// Bun and the Rust test router use in-process provider doubles, never real services.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shadowHome, signed, response } from "./lib/rust-port-home.mjs";
import { checkReads, snapshot } from "./lib/rust-port-read-check.mjs";
import { SECRET } from "./lib/rust-port-shadow.mjs";

const path = "/api/v1/stock/search";
const viewer = signed(3);
const cases = [
  [{}, "?q=blocked", 401], [signed(4), "", 401], [{Authorization: "Bearer none"}, "?q=x", 401],
  [viewer, "", 400], [viewer, "?q=+%20", 400], [viewer, "?q=&q=ignored", 400],
  [viewer, "?q=forest", 200], [signed(2), "/?q=forest&page=2.8", 200],
  [signed(1), "?q=+a%2Bb+%26+caf%C3%A9+&page=-1", 200],
  [viewer, "?q=x&q=y&page=0x12", 200], [viewer, "?q=forest&page=bad", 200],
  [viewer, "?q=forest&page=1e3", 200], [viewer, "?q=forest", 200, "HEAD"],
  [viewer, "?q=empty", 200], [viewer, "?q=noitems", 200],
  [viewer, "?q=denied", 502], [viewer, "?q=timeout", 502], [viewer, "?q=malformed", 502],
  [viewer, "?q=invalid", 502], [viewer, "?q=nullrow", 502], [viewer, "?q=ratelimit", 502],
  [{ "Sec-Fetch-Site": "cross-site" }, "", 403, "POST"],
  [{ "Sec-Fetch-Site": "same-origin" }, "", 405, "POST"],
];
// The temporary preload replaces fetch before any application module runs.
const preload = `
import { appendFileSync, writeFileSync } from "node:fs";
writeFileSync("mock-ready", "yes");
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const q = u.searchParams.get("q") ?? u.searchParams.get("query");
  const first = { id: "1", creator: "One", url: "https://example.test/a", title: "Green", license: "by-sa",
    urls: { regular: "https://example.test/a", small: "https://example.test/s" }, description: "Green", user: { name: "One" } };
  const second = {id: 3, url: "b", thumbnail: "tn", license: "cc0", urls: {regular: "b"}, alt_description: "Alt"};
  const results = [first, second, { url: "c", license: "pdm" }, {url: "d"}, {id:"discard"}];
  const data = { empty: {}, noitems: {results:null}, invalid: {results:42}, nullrow: {results:[null]} }[q] ?? {results};
  const body = q === "malformed" ? "{" : JSON.stringify(data);
  const status = q === "denied" ? 401 : q === "ratelimit" ? 429 : q === "timeout" ? 0 : 200;
  appendFileSync("requests", JSON.stringify({url: String(url), auth: init.headers?.Authorization ?? null, body, status}) + "\\n");
  if (!status) throw new Error("synthetic timeout");
  return new Response(body, { status });
};`;

async function compare(key, demo) {
  const f = shadowHome({ OS_UNSPLASH_ACCESS_KEY: key, NEXT_PUBLIC_OS_DEMO: demo ? "1" : "0",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
  try {
    const mock = join(f.home, "../provider.mjs"), requests = join(f.home, "../requests");
    writeFileSync(mock, preload);
    writeFileSync(requests, "");
    const bun = await f.start(true, {}, mock);
    assert.ok(existsSync(join(f.home, "../mock-ready")));
    const before = snapshot(f.home);
    const input = demo ? [[viewer, "?q=forest", 401], [signed(1), "", 401]] : cases;
    const rows = [];
    let used = 0;
    for (const [headers, suffix, status, method = "GET"] of input) {
      const target = path + suffix;
      const result = await response(bun.port, target, headers, method);
      assert.equal(result.status, status, target);
      assert.equal(result.handler, null);
      const calls = readFileSync(requests, "utf8").split("\n").filter(Boolean);
      assert.equal(calls.length, used + Number(status === 200 || status === 502));
      const upstream = calls.length > used ? JSON.parse(calls[used++]) : null;
      rows.push({ target, method, headers, result, upstream });
    }
    await f.stop(bun.child);
    assert.deepEqual(snapshot(f.home), before);
    if (!process.argv.includes("--baseline")) {
      const file = join(f.home, "../stock.json");
      writeFileSync(file, JSON.stringify({ rows, home: f.home, secret: SECRET, key: key ?? "", demo }));
      const output = execFileSync("cargo", ["test", "--locked", "--manifest-path", "rust-shell/Cargo.toml",
        "-p", "mso-server", "--lib", "stock::tests::router_parity", "--", "--exact", "--nocapture"],
      { env: { ...process.env, MSO_STOCK_REPLAY: file }, encoding: "utf8" });
      assert.ok(output.includes("matched " + rows.length + " stock responses"));
      assert.deepEqual(snapshot(f.home), before);
    }
    console.log(demo ? "demo" : key?.trim() ? "Unsplash" : "Openverse", rows.length, "responses,", used, "mock calls");
  } finally {
    await f.close();
  }
}
await compare(undefined, false);
await compare("  synthetic-only  ", false);
await compare("  ", true);

// Exercise the unmodified standalone binary too. No request here can reach a provider.
await checkReads("stock", {}, () => ({
  cases: [[path, viewer, 400], [path, {}, 401], [path + "/?q=+", viewer, 400, "HEAD"]],
  fallback: 0,
}));
