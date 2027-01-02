#!/usr/bin/env node
// Owner discovery only. Never send a transfer POST to the Bun application.
import assert from "node:assert/strict";
import { signed } from "./lib/rust-port-home.mjs";
import { checkReads } from "./lib/rust-port-read-check.mjs";
import { session } from "./lib/rust-port-shadow.mjs";

const path = "/api/v1/integrations/transfer", owner = signed(1);
const fallback = "http://localhost:4005";
for (const [raw, origin, demo = false] of [
  ["https://mso.example.com", "https://mso.example.com"],
  [" https://MSO.Example.test:443/path?q=1#fragment ", "https://mso.example.test"],
  ["http://127.0.0.2:8080/foo", "http://127.0.0.2:8080"],
  ["http://[::1]/transfer", "http://[::1]"],
  ["http://localhost:80", "http://localhost"],
  ["https://例え.test:8443/a", "https://xn--r8jz45g.test:8443"],
  ["https://user:pass@example.test", fallback], ["http://remote.test", fallback],
  ["", fallback], ["bad", fallback], ["https://demo.test", "https://demo.test", true],
]) {
  const env = { OS_PUBLIC_ORIGIN: raw, OS_MCP_UI_ORIGIN: "https://ui.test", NEXT_PUBLIC_OS_DEMO: demo ? "1" : "0" };
  await checkReads("integration_transfer", env, () => {
    const canonical = raw === "https://mso.example.com";
    const success = demo ? 403 : 200;
    const cases = [[path, owner, success], [path + "/?download=1", owner, success, "HEAD"],
      [path + "?user=test&connection=test", { ...owner, Origin: "https://other.test",
        "X-Forwarded-Host": "other.test", "Sec-Fetch-Site": "cross-site" }, success],
      [path, {}, 403, "GET", "owner_required"]];
    if (canonical) {
      for (const headers of [signed(2), signed(3), signed(4), signed(9),
        { Cookie: "session=" + session({ expires_at: 1 }) }, { Cookie: "session=" + session({ cookie_epoch: "old-epoch-00000000" }) },
        { Cookie: "session=" + session() + "; " + signed(3).Cookie }, { Authorization: "Bearer synthetic" }]) {
        cases.push([path, headers, 403, "GET", "owner_required"]);
      }
      cases.push([path + "/", { Cookie: "__Host-session=broken; session=" + session() }, 200],
        [path, {}, 403, "HEAD"], [path, { ...owner, Host: "camoufox.example.com" }, 404],
        [path, {}, 405, "TRACE"], ["http://mso.example.com" + path, owner, 400],
        [path, {}, 405, "OPTIONS"], [path, owner, 405, "DELETE"],
        [path, { "Sec-Fetch-Site": "cross-site" }, 403, "PATCH"]);
    }
    // SessionSource admits the exact cockpit or loopback. Exercise unusual startup origins via loopback.
    if (!canonical) for (const row of cases) row[1] = { ...row[1], Host: "localhost:4005" };
    return { cases, unported: canonical ? [[path, "POST"], [path + "/", "POST"], [path + "/extra", "GET"]] : [],
      afterProbe({ headers, status, body }) {
        if (status !== 200 && status !== 403) return;
        if (status === 403 && body && JSON.parse(Buffer.from(body, "base64")).error === "cross_origin_blocked") return;
        assert.equal(headers["cache-control"], "no-store, private");
        assert.equal(headers.pragma, "no-cache");
        assert.equal(headers.expires, "0");
        assert.equal(headers["referrer-policy"], "no-referrer");
        assert.equal(headers["content-type"], "application/json");
        if (body) assert.equal(Buffer.from(body, "base64").toString(), JSON.stringify(status === 200
          ? { url: origin + "/integrations?transfer=1", format: "integration-bundle", version: 1 }
          : { error: "owner_required" }));
      } };
  });
}
