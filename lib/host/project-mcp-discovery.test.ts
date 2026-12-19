import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shortId } from "./project-identity";
import { resolveMcpInstallTarget } from "./mcp-install-target";
import { listProjectMcpToolPage, callProjectMcpTool } from "./project-mcp-client";
import { readCatalogPage } from "./project-mcp-cache";
import { discoveryQuery, selectTools } from "./project-mcp-selection";

const descriptor = (name: string) => ({ name, inputSchema: { type: "object" } });
const seen: string[] = [];
let rejectCall = false;
let tools = ["read_a", "read_b", "readInvoiceTotal"];
let root: string;
vi.mock("./ssrf", () => ({ safeProviderFetch: async (_url: string, init: RequestInit) => {
  const { method, id } = JSON.parse(String(init.body));
  seen.push(method);
  if (method === "tools/call" && rejectCall) return new Response(null, { status: 401 });
  const data = method === "tools/list" ? { tools: tools.map(descriptor) } : {};
  return Response.json({ jsonrpc: "2.0", id, result: { resultType: "complete", ...data } });
} }));

async function projects() {
  root = await mkdtemp(join(tmpdir(), "mcp-discovery-"));
  const paths = ["east", "west"].map(name => join(root, name, "widget"));
  vi.stubEnv("OS_FS_READ_ROOTS", [join(root, "east"), join(root, "west")].join(":"));
  for (const dir of paths) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { shop: { url: "https://shop.test/mcp" } } }));
  }
  return paths;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  seen.length = 0;
  rejectCall = false;
  tools = ["read_a", "read_b", "readInvoiceTotal"];
  if (root) { await rm(root, { recursive: true, force: true }); root = ""; }
});

describe("project MCP discovery", () => {
  it("prefers exact IDs, requires all normalized terms and keeps ambiguous results stable", () => {
    const rows = ["get_invoice_pdf", "get_invoice", "getInvoiceTotal"].map(descriptor);
    expect(selectTools(rows, "get_invoice", false).selection).toEqual({ status: "exact", name: "get_invoice" });
    expect(selectTools(rows, "TOTAL invoice invoice", false).selection).toEqual({ status: "unique", name: "getInvoiceTotal" });
    const ambiguous = selectTools(rows, "invoice", false);
    expect(ambiguous.selection).toEqual({ status: "ambiguous" });
    expect(ambiguous).toEqual(selectTools([...rows].reverse(), "invoice", false));
    expect(selectTools(rows, "get invoice", true).selection).toEqual({ status: "ambiguous" });
    expect(selectTools(rows, "invoice total", true).selection).toEqual({ status: "incomplete" });
    expect(selectTools(rows, "invoice unknown", false).selection).toEqual({ status: "none" });
    for (const bad of [null, 7, "", "....", "a".repeat(129), "a/b"]) expect(() => discoveryQuery(bad)).toThrow();
  });

  it("refuses duplicate names across roots, while accepting an exact ID", async () => {
    const [, west] = await projects();
    await expect(resolveMcpInstallTarget("widget")).rejects.toThrow(/ambiguous/);
    const id = shortId(join(root, "west")) + "/widget";
    await expect(resolveMcpInstallTarget(id)).resolves.toMatchObject({ path: west, id });
  });

  it("coalesces HTTP reads before slicing, partitions projects and callers, and binds cursors", async () => {
    const [a, b] = await projects();
    const list = (path: string, user: string, query: string, cursor?: string) =>
      listProjectMcpToolPage(path, "shop", { query, cursor, limit: 1 }, user);
    const [one, two] = await Promise.all([list(a, "A", "read"), list(a, "A", "total")]);
    expect(one.nextCursor).toBeTruthy();
    expect(two.tools[0].name).toBe("readInvoiceTotal");
    expect(seen).toEqual(["server/discover", "tools/list"]);
    await expect(list(a, "A", "total", one.nextCursor)).rejects.toThrow(/cursor/);
    await expect(list(a, "B", "read", one.nextCursor)).rejects.toThrow(/cursor/);
    await expect(list(b, "A", "read", one.nextCursor)).rejects.toThrow(/cursor/);
    one.tools[0].name = "changed";
    expect(await list(a, "A", "read")).toMatchObject({ cached: true, selection: { status: "ambiguous" } });
    expect((await list(a, "A", "read")).tools[0].name).not.toBe("changed");
    await list(a, "B", "read");
    await list(b, "A", "read");
    expect(seen).toEqual(Array(3).fill(["server/discover", "tools/list"]).flat());
  });

  it("expires the HTTP session and forgets removed header bindings on refresh", async () => {
    const [path] = await projects();
    vi.useFakeTimers({ toFake: ["Date"] });
    const list = (refresh = false) => listProjectMcpToolPage(path, "shop", { refresh });
    await list();
    vi.advanceTimersByTime(30_001);
    expect((await list()).cached).toBe(false);
    tools = ["read_b"];
    expect((await list(true)).tools.map(t => t.name)).toEqual(tools);
    await expect(callProjectMcpTool(path, "shop", "read_a", {})).rejects.toThrow(/absent/);
    expect(seen).not.toContain("tools/call");
    expect(seen.filter(method => method === "server/discover")).toHaveLength(3);
  });

  it("does not extend late catalog pages past the negotiated session", async () => {
    const [path] = await projects();
    vi.useFakeTimers({ toFake: ["Date"] });
    await callProjectMcpTool(path, "shop", "read_a", {});
    vi.advanceTimersByTime(25_000);
    expect((await listProjectMcpToolPage(path, "shop")).cacheTtlMs).toBeLessThanOrEqual(5000);
    vi.advanceTimersByTime(5_001);
    expect((await listProjectMcpToolPage(path, "shop")).cached).toBe(false);
    expect(seen.filter(method => method === "server/discover")).toHaveLength(2);
  });

  it("drops cached schema and session after a provider denial without repeating the call", async () => {
    const [path] = await projects();
    await listProjectMcpToolPage(path, "shop");
    rejectCall = true;
    await expect(callProjectMcpTool(path, "shop", "read_b", {})).rejects.toThrow(/401/);
    tools = ["read_a"];
    const next = await listProjectMcpToolPage(path, "shop");
    expect(next.cached).toBe(false);
    expect(next.tools.map(t => t.name)).toEqual(tools);
    expect(seen).toEqual(["server/discover", "tools/list", "tools/call", "server/discover", "tools/list"]);
  });

  it("rechecks authority between implicit schema lookup and direct execution", async () => {
    const [path] = await projects();
    const check = async () => {
      if (seen.includes("tools/list")) throw new Error("permission revoked");
    };
    await expect(callProjectMcpTool(path, "shop", "read_a", {}, "A", check)).rejects.toThrow("permission revoked");
    expect(seen).toEqual(["server/discover", "tools/list"]);
  });

  it("never replaces a refresh with an earlier pending request or caches an error", async () => {
    const page = { tools: [], hash: "fresh" };
    const load = vi.fn(async () => page);
    const pending = Promise.withResolvers<typeof page>();
    const first = readCatalogPage("test", undefined, false, () => pending.promise);
    await readCatalogPage("test", undefined, true, load);
    pending.resolve({ ...page, hash: "stale" });
    await expect(first).rejects.toThrow(/changed/);
    await expect(readCatalogPage("test", undefined, false, load)).resolves.toMatchObject({ page });
    expect(load).toHaveBeenCalledTimes(1);
    await expect(readCatalogPage("test", undefined, true, async () => { throw new Error("offline"); })).rejects.toThrow(/offline/);
    await expect(readCatalogPage("test", undefined, false, load)).resolves.toMatchObject({ cached: false });
  });
});
