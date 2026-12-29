// The production request shape for an app host.
//
// Traefik passes `Host: <app>.mso.example.com` through (passHostHeader) while
// `x-forwarded-proto: https` makes MsoURL describe the plain-HTTP listener with a
// synthetic `https://localhost:PORT` origin. The router serves the rewrite locally
// only when the destination origin equals that origin.
//
// The old code downgraded the loopback scheme to `http:` before building the target.
// The destination then had a different origin than initUrl, so Next classified the
// rewrite as external, self-hopped it over the network against the public Host, and
// middleware re-ran there as a NON-app host — stripping the managed-app marker and
// 404ing the proxy route. proxy.ts builds the destination from msoUrl.origin.
import { afterEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";
vi.mock("@/lib/managed-apps/session", () => ({ gateManagedApp: vi.fn(async () => null) }));

const TEMPLATE = "{id}.mso.example.com";
const APP_HOST_HEADER = "x-os-managed-app-host";

async function loadProxy(template: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE", template);
  return (await import("../../proxy")).proxy;
}

/** As it reaches middleware behind a TLS-terminating proxy: Host is the app name and
 *  msoUrl is a synthetic https loopback derived from x-forwarded-proto. */
function proxyReq(
  host: string,
  path: string,
  init: { method?: string; headers?: HeadersInit; body?: string } = {},
): MsoRequest {
  const headers = new Headers(init.headers);
  headers.set("host", host);
  headers.set("x-forwarded-proto", "https");
  return new MsoRequest(`https://127.0.0.1:3000${path}`, { ...init, headers });
}

const rewriteOf = (res: Response) => res.headers.get("x-mso-rewrite");
const stampedHost = (res: Response) =>
  res.headers.get(`x-mso-request-${APP_HOST_HEADER}`);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the app-host rewrite keeps msoUrl's exact origin", () => {
  it.each([
    ["orca", "/web-index.html", "/web-index.html"],
    ["orca", "", ""],
    ["orca", "-other", "/api/v1/managed-apps/orca/proxy-other"],
    ["hermes", "/x", "/api/v1/managed-apps/orca/proxy/x"],
  ])("normalizes a single exact prefix only for the resolved app (%s, %s)", async (marker, suffix, expected) => {
    const proxy = await loadProxy(TEMPLATE);
    const prefix = "/api/v1/managed-apps/orca/proxy";
    const res = await proxy(proxyReq("orca.mso.example.com", prefix + suffix + "?tab=1", {
      headers: { [APP_HOST_HEADER]: marker },
    }));
    expect(stampedHost(res)).toBe("orca");
    const url = new URL(rewriteOf(res)!);
    expect(url.pathname).toBe(prefix + expected);
    expect(url.search).toBe("?tab=1");
  });

  it("classifies the rewrite as same-origin instead of downgrading to http", async () => {
    const proxy = await loadProxy(TEMPLATE);
    const request = proxyReq("orca.mso.example.com", "/web-index.html?tab=1");
    // Guard the fixture: the whole point is a synthetic https loopback origin.
    expect(request.msoUrl.origin).toBe("https://localhost:3000");
    const res = await proxy(request);
    const dest = new URL(rewriteOf(res)!);
    // Equal origin is what makes the router serve the rewrite locally;
    // the old `http://localhost:3000` differed and became an external self-hop.
    expect(dest.origin).toBe(request.msoUrl.origin);
    expect(dest.protocol).toBe("https:");
    expect(dest.pathname).toBe("/api/v1/managed-apps/orca/proxy/web-index.html");
    expect(dest.search).toBe("?tab=1");
  });

  it("still overwrites the client marker when the msoUrl host is loopback", async () => {
    const proxy = await loadProxy(TEMPLATE);
    const res = await proxy(
      proxyReq("orca.mso.example.com", "/", {
        headers: { [APP_HOST_HEADER]: "hermes" },
      }),
    );
    expect(stampedHost(res)).toBe("orca");
    expect(new URL(rewriteOf(res)!).origin).toBe("https://localhost:3000");
  });
});
