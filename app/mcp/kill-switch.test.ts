import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCompiledRoutes } from "@/lib/http/router";

beforeEach(() => vi.stubEnv("OS_PUBLIC_ORIGIN", "https://mso.example.test"));
afterEach(() => vi.unstubAllEnvs());

// Every exported method of every MCP/OAuth route, so a route added later is covered too.
const routes = getCompiledRoutes().filter(({ pattern }) => /^\/(?:mcp|oauth\/|\.well-known\/oauth-)/.test(pattern));

describe("OS_MCP_ENABLED kill switch", () => {
  it.each(["0", "", "true"])("answers 404 on every method of every public MCP route when set to %j", async (value) => {
    vi.stubEnv("OS_MCP_ENABLED", value);
    expect(routes.length).toBeGreaterThanOrEqual(7);
    for (const { pattern, filePath } of routes) {
      const mod = await import(filePath) as Record<string, unknown>;
      for (const [method, handler] of Object.entries(mod)) {
        if (typeof handler !== "function" || method !== method.toUpperCase()) continue;
        const req = new Request("https://mso.example.test" + pattern, { method });
        const res = await (handler as (req: Request) => Promise<Response>)(req);
        expect(res.status, `${method} ${pattern}`).toBe(404);
      }
    }
  });

  it("serves the RFC 9728 path-inserted metadata for the /mcp resource", async () => {
    vi.stubEnv("OS_MCP_ENABLED", "1");
    const route = routes.find(({ pattern }) => pattern === "/.well-known/oauth-protected-resource/mcp");
    expect(route).toBeDefined();
    const { GET } = await import(route!.filePath);
    const res: Response = await GET(new Request("https://mso.example.test" + route!.pattern));
    expect(await res.json()).toMatchObject({ resource: "https://mso.example.test/mcp", authorization_servers: ["https://mso.example.test"] });
  });
});
