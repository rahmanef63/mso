import { afterEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";

const TEMPLATE = "{id}.mso.example.com";

async function loadProxy(template: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE", template);
  return (await import("./proxy")).proxy;
}

function req(
  host: string,
  path: string,
  init: { method?: string; headers?: HeadersInit; body?: string } = {},
): MsoRequest {
  const headers = new Headers(init.headers);
  headers.set("host", host);
  return new MsoRequest(`https://${host}${path}`, { ...init, headers });
}

const rewriteOf = (res: Response) => res.headers.get("x-mso-rewrite");

afterEach(() => {
  vi.unstubAllEnvs();
});

// The session cookie is widened to Domain=mso.example.com, so ANY host under that
// name receives it. A host in the namespace that is not one of the apps must
// therefore 404 rather than serve the cockpit — otherwise adding a DNS record is
// enough to hand a page a fully authenticated cockpit, with no code change at all.
describe("an unclaimed host inside the app namespace serves nothing", () => {
  it.each([
    "staging.mso.example.com",
    "deep.sub.mso.example.com",
    "xhermes.mso.example.com",
  ])("404s %s", async (host) => {
    const proxy = await loadProxy(TEMPLATE);
    for (const path of [
      "/",
      "/api/v1/exec/run",
      "/api/auth/login",
      "/_next/static/chunks/main.js",
    ]) {
      const res = await proxy(req(host, path));
      expect(res.status).toBe(404);
      expect(rewriteOf(res)).toBeNull();
    }
  });

  it("refuses only the namespace: the cockpit, its siblings and single-origin mode all still serve", async () => {
    const split = await loadProxy(TEMPLATE);
    for (const host of [
      "mso.example.com",
      "api-mso.example.com",
      "rahmanef.com",
    ]) {
      expect((await split(req(host, "/files"))).status).toBe(200);
    }
    const single = await loadProxy("");
    expect(
      (await single(req("staging.mso.example.com", "/files"))).status,
    ).toBe(200);
  });
});

describe("single-origin mode (template unset) is unchanged", () => {
  it("stamps a nonce + document policy on a page", async () => {
    const proxy = await loadProxy("");
    const res = await proxy(req("mso.example.com", "/files"));
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(res.headers.get("x-mso-request-x-nonce")).toBeTruthy();
  });

  it("waves through the paths the matcher used to exclude, with no policy", async () => {
    const proxy = await loadProxy("");
    for (const path of [
      "/_next/static/chunks/main.js",
      "/_next/image?url=%2Fx.png",
      "/favicon.ico",
    ]) {
      const res = await proxy(req("mso.example.com", path));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toBeNull();
      expect(res.headers.get("x-mso-request-x-nonce")).toBeNull();
    }
  });

  it("never treats an app-shaped host as an app host", async () => {
    const proxy = await loadProxy("");
    const res = await proxy(req("hermes.mso.example.com", "/"));
    expect(rewriteOf(res)).toBeNull();
  });

  it("still blocks a cross-site mutating /api and leaves reads alone", async () => {
    const proxy = await loadProxy("");
    const blocked = await proxy(
      req("mso.example.com", "/api/v1/exec/run", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      }),
    );
    expect(blocked.status).toBe(403);
    const read = await proxy(req("mso.example.com", "/api/v1/sys/status"));
    expect(read.status).toBe(200);
    expect(read.headers.get("content-security-policy")).toBeNull();
  });

  it("treats A2A discovery and protocol routes as machine surfaces, not documents", async () => {
    const proxy = await loadProxy("");
    for (const path of ["/.well-known/agent-card.json", "/a2a/v1"]) {
      const res = await proxy(req("mso.example.com", path));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toBeNull();
      expect(res.headers.get("x-mso-request-x-nonce")).toBeNull();
    }
  });

  it("lets remote bearer-authenticated A2A POST reach the route while keeping owner A2A management CSRF-protected", async () => {
    const proxy = await loadProxy("");
    const protocol = await proxy(
      req("mso.example.com", "/a2a/v1", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "ListTasks",
          params: {},
        }),
      }),
    );
    expect(protocol.status).toBe(200);
    expect(protocol.headers.get("content-security-policy")).toBeNull();

    const management = await proxy(
      req("mso.example.com", "/api/v1/a2a", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
        body: JSON.stringify({ action: "state" }),
      }),
    );
    expect(management.status).toBe(403);
    expect(await management.json()).toEqual({ error: "cross_origin_blocked" });
  });

  // Full coverage of this bridge (forged cookie, revoked device, upgrade, off-box
  // destination) lives in proxy-websocket.test.ts, which has the session harness.
  it("does not let an unverified cookie near the camoufox VNC bridge", async () => {
    const proxy = await loadProxy("");
    const res = await proxy(
      req("mso.example.com", "/camoufox-vnc/", {
        headers: { cookie: "session=anything" },
      }),
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("x-mso-rewrite")).toBeNull();
  });

  it("allows cross-origin workflow webhook triggers while keeping workflow management CSRF-protected", async () => {
    const proxy = await loadProxy("");
    const webhook = await proxy(
      req("mso.example.com", "/api/v1/workflows/webhook/graph-1/hook", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
        body: JSON.stringify({ event: "smoke" }),
      }),
    );
    expect(webhook.status).toBe(200);

    const management = await proxy(
      req("mso.example.com", "/api/v1/workflows", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
        body: JSON.stringify({ action: "create" }),
      }),
    );
    expect(management.status).toBe(403);
    expect(await management.json()).toEqual({ error: "cross_origin_blocked" });

    for (const path of [
      "/api/v1/channels/discord/11111111-1111-1111-1111-111111111111",
      "/api/v1/channels/telegram/11111111-1111-1111-1111-111111111111",
    ]) {
      const inbound = await proxy(
        req("mso.example.com", path, {
          method: "POST",
          headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
          body: "{}",
        }),
      );
      expect(inbound.status).toBe(200);
    }

    const channelCollection = await proxy(
      req("mso.example.com", "/api/v1/channels", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(channelCollection.status).toBe(403);
  });

  it("blocks cross-origin and same-site POST /oauth/authorize while keeping GET /oauth/authorize nonced and MCP protocol routes exempt", async () => {
    const proxy = await loadProxy("");
    const deniedHeaders: Array<Record<string, string>> = [
      { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" },
      { origin: "https://hermes.mso.example.com" }, {},
    ];
    for (const headers of deniedHeaders) {
      const denied = await proxy(req("mso.example.com", "/oauth/authorize", { method: "POST", headers }));
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "cross_origin_blocked" });
    }
    const trailingSlashDenied = await proxy(req("mso.example.com", "/oauth/authorize/", { method: "POST", headers: { "sec-fetch-site": "same-site" } }));
    expect(trailingSlashDenied.status).toBe(403);

    const allowedHeaders: Array<Record<string, string>> = [
      { "sec-fetch-site": "same-origin" }, { origin: "https://mso.example.com" },
      { cookie: "__Host-session=signed-token" },
    ];
    for (const headers of allowedHeaders) {
      const allowed = await proxy(req("mso.example.com", "/oauth/authorize", { method: "POST", headers }));
      expect(allowed.status).toBe(200);
      expect(allowed.headers.get("content-security-policy")).toMatch(/'nonce-[^']+'/);
    }

    const consentPage = await proxy(req("mso.example.com", "/oauth/authorize?client_id=test"));
    expect(consentPage.status).toBe(200);
    expect(consentPage.headers.get("content-security-policy")).toMatch(/'nonce-[^']+'/);
    expect(consentPage.headers.get("x-frame-options")).toBe("DENY");

    for (const [path, method] of [["/mcp", "POST"], ["/oauth/token", "POST"], ["/oauth/register", "POST"], ["/.well-known/oauth-authorization-server", "GET"]] as const) {
      const res = await proxy(req("mso.example.com", path, { method, headers: { "sec-fetch-site": "cross-site" } }));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toBeNull();
    }
  });

  it("enforces path boundaries on excluded static prefixes and stamps X-Frame-Options: DENY on documents only", async () => {
    const proxy = await loadProxy("");
    const immutableAsset = await proxy(req("mso.example.com", "/_app/immutable/entry/app.js"));
    expect(immutableAsset.status).toBe(200);
    expect(immutableAsset.headers.get("content-security-policy")).toBeNull();

    for (const bypassPath of ["/_app/immutable", "/_app/immutable/", "/_app/immutable-evil", "/_next/static-evil", "/_next/image-evil", "/favicon.ico.html"]) {
      const res = await proxy(req("mso.example.com", bypassPath));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-security-policy")).toMatch(/'nonce-[^']+'/);
      expect(res.headers.get("x-frame-options")).toBe("DENY");
    }

    // Legitimately framed API/embed routes own their own X-Frame-Options: SAMEORIGIN.
    for (const framedPath of ["/api/v1/features/demo/index.html", "/integrations/embed", "/integrations/manager"]) {
      const res = await proxy(req("mso.example.com", framedPath));
      expect(res.status).toBe(200);
      expect(res.headers.get("x-frame-options")).toBeNull();
    }
  });

});
