import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../../proxy";
import { MsoResponse } from "./mso-fetch";
import { dispatchMsoRequest, getCompiledRoutes } from "./router";

vi.mock("../../proxy", () => ({ proxy: vi.fn() }));
vi.mock("./server-bootstrap", () => ({ onRequestError: vi.fn() }));

const origin = "https://mso.example.com";
const roots: string[] = [];

function fixture() {
  const root = fs.mkdtempSync(path.join(process.cwd(), ".tmp-router-dispatch-"));
  roots.push(root);
  const dir = path.join(root, "app/api/sw");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "route.ts"), "");
  const [route] = getCompiledRoutes(root);
  return { root, route };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("Web Fetch dispatch", () => {
  it("keeps route modules local to the resolved app root", () => {
    const { root, route } = fixture();
    expect(getCompiledRoutes(root + "/.")[0]).toBe(route);
    expect(getCompiledRoutes(path.join(root, "empty"))).toEqual([]);
    expect(getCompiledRoutes(root)[0].filePath).toBe(path.join(root, "app/api/sw/route.ts"));
  });

  it.each(["/api/sw", "/sw.js", "/local-rewrite"])("propagates in-flight cancellation for %s", async (url) => {
    const { root, route } = fixture();
    const controller = new AbortController();
    const reason = new Error("client disconnected");
    vi.mocked(proxy).mockResolvedValue(url === "/local-rewrite"
      ? MsoResponse.rewrite("/api/sw")
      : MsoResponse.next());
    route.mod = {
      GET(req) {
        controller.abort(reason);
        return Response.json({ path: req.msoUrl.pathname, aborted: req.signal.aborted, reason: req.signal.reason === reason });
      },
    };
    const response = await dispatchMsoRequest(new Request(origin + url, { signal: controller.signal }), root);
    expect(await response.json()).toEqual({ path: "/api/sw", aborted: true, reason: true });
  });

  it("propagates cancellation to upstream fetch and preserves the rewritten POST", async () => {
    const controller = new AbortController();
    const destination = "https://upstream.example.com/submit";
    vi.mocked(proxy).mockResolvedValue(MsoResponse.rewrite(destination, {
      request: { headers: new Headers({ "x-test": "forwarded" }) },
    }));
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      expect(url.href).toBe(destination);
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("manual");
      expect(new Headers(init.headers).get("x-test")).toBe("forwarded");
      expect(await new Response(init.body).text()).toBe("sample");
      controller.abort();
      expect(init.signal?.aborted).toBe(true);
      return new Response(null, { status: 204 });
    });
    const req = new Request(origin + "/submit", { method: "POST", body: "sample", signal: controller.signal });
    expect((await dispatchMsoRequest(req)).status).toBe(204);
  });

  it("advertises the GET fallback for HEAD but does not synthesize OPTIONS", async () => {
    const { root, route } = fixture();
    vi.mocked(proxy).mockResolvedValue(MsoResponse.next());
    route.mod = { GET: () => new Response(null, { status: 204 }) };
    const send = (method: string) => dispatchMsoRequest(new Request(origin + "/api/sw", { method }), root);
    expect((await send("HEAD")).status).toBe(204);
    const response = await send("OPTIONS");
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect(await response.json()).toEqual({ error: "Method Not Allowed" });
  });

  it("does not imply HEAD for a POST-only handler or route POST /sw.js to it", async () => {
    const { root, route } = fixture();
    vi.mocked(proxy).mockResolvedValue(MsoResponse.next());
    route.mod = { POST: () => new Response(null, { status: 204 }) };
    const head = await dispatchMsoRequest(new Request(origin + "/api/sw", { method: "HEAD" }), root);
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("POST");
    const post = await dispatchMsoRequest(new Request(origin + "/sw.js", { method: "POST" }), root);
    expect(post.status).toBe(404);
  });

  it("keeps explicit HEAD and OPTIONS handlers and lists supported methods once", async () => {
    const { root, route } = fixture();
    vi.mocked(proxy).mockResolvedValue(MsoResponse.next());
    route.mod = {
      GET: () => new Response(),
      HEAD: () => new Response(null, { status: 202 }),
      OPTIONS: () => new Response(null, { status: 204 }),
    };
    const send = (method: string) => dispatchMsoRequest(new Request(origin + "/api/sw", { method }), root);
    expect((await send("HEAD")).status).toBe(202);
    expect((await send("OPTIONS")).status).toBe(204);
    expect((await send("POST")).headers.get("allow")).toBe("GET, HEAD, OPTIONS");
  });
});
