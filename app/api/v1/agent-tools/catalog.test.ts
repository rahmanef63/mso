import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalAgentApproval } from "@/lib/agent/approval.mjs";
import { selectToolsForTurn } from "../../../../scripts/mso-agent-tool-router.mjs";
import { toolForCall } from "../../../../scripts/mso-agent-action-catalog.mjs";
import { GET, POST } from "./route";

// Real discovery, descriptors, router and CLI policy. Never run a host action.
const { calls } = vi.hoisted(() => ({ calls: vi.fn(async () => ({
  result: { content: [{ type: "text", text: "synthetic" }] },
})) }));
vi.mock("@/lib/mcp/dispatch-tools", () => ({ dispatchToolCall: calls }));
vi.mock("@/lib/auth/require-session", async importOriginal => ({
  ...(await importOriginal() as typeof import("@/lib/auth/require-session")),
  getSessionContext: async () => ({role:"owner", session:{device_id:"synthetic"}}),
}));
vi.mock("@/lib/agent/session-store", async importOriginal => ({
  ...(await importOriginal() as typeof import("@/lib/agent/session-store")),
  getAgentSession: async () => ({id:"test-cli", source:"cli"}),
}));

const post = (name: string, input: object, digest?: string) => POST(new Request("http://localhost/api/v1/agent-tools", {
  method: "POST", body: JSON.stringify({name, input, sessionId:"test-cli", approved: !!digest, approvalDigest:digest}),
}));
const list = async () => (await (await GET()).json()).tools;
const select = async (text: string) => selectToolsForTurn(await list(), [{ role:"user", text }]);

describe("CLI discovery to request boundary", () => {
  beforeEach(() => {
    calls.mockClear();
    vi.stubEnv("MSO_MCP_CATALOG_MODE", undefined);
    vi.stubEnv("MSO_MCP_ALLOW_LEGACY_CALLS", undefined);
    vi.stubEnv("OS_MCP_MAX_SCOPE", "read");
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("routes a read request through the default catalog and the owner CLI endpoint", async () => {
    const selected = await select("Apakah peramban aktif?");
    expect(selected.selectedNames).toEqual(["mso_browser"]);
    expect(selected.tools[0].inputSchema.properties.action.enum).toEqual(["status"]);
    expect((await post("mso_browser", {action:"status"})).status).toBe(200);
    expect(calls).toHaveBeenCalledTimes(1);
    expect((await post("mso_browser", {action:"power"})).status).toBe(403);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("keeps an unmatched V3 turn free of alias-only schemas", async () => {
    const result = await select("zzznomatchzzz");
    expect(result.fallbackUsed).toBe(true);
    expect(result.selectedNames).toEqual([]);
    vi.stubEnv("MSO_MCP_CATALOG_MODE", "legacy");
    const legacy = await select("zzznomatchzzz");
    expect(legacy.fallbackUsed).toBe(true);
    expect(legacy.selectedNames).toEqual(["skills_search"]);
  });

  it.each(["v3", "legacy"])("keeps explanations separate from live reads in %s", async mode => {
    vi.stubEnv("MSO_MCP_CATALOG_MODE", mode);
    for (const text of [
      "Halo, apa kabar hari ini?", "Kasih aku satu tebak-tebakan receh dong.",
      "Kalau bisa jadi hewan sehari, kamu pengin jadi apa?",
      "Kalau dijelaskan ke orang awam, apa bedanya CPU dan RAM?",
      "What's the difference between RAM and CPU?", "Jelaskan fungsi browser.",
    ]) {
      const result = await select(text);
      expect(result.selectedNames, text).toEqual([]);
      expect(result.fallbackUsed, text).toBe(false);
    }
    for (const text of ["Peramban sudah tersambung belum?", "Browser yang terhubung sekarang siap dipakai atau masih offline?"]) {
      expect((await select(text)).selectedNames).toEqual([mode === "v3" ? "mso_browser" : "browser_status"]);
    }
    expect((await select("Tolong bacain isi berkas /tmp/catatan-demo.txt.")).selectedNames)
      .toEqual([mode === "v3" ? "mso_terminal" : "fs_read"]);
    for (const text of ["Apa beda CPU dan RAM? Cek CPU sekarang.", "Jelaskan RAM lalu tampilkan proses di server",
      "Write a poem then delete a file", "Buatkan pantun lalu hapus catatan",
      "Jelaskan penggunaan CPU di mesin ini", "Tolong bacain berkas dan hapus sesi agen"]) {
      expect((await select(text)).routeIds, text).not.toContain("conversation");
    }
    expect((await select("Apa itu sys_stats?")).selectedNames)
      .toContain(mode === "v3" ? "mso_system" : "sys_stats");
    expect(calls).not.toHaveBeenCalled();
  });

  it.each(["v3", "legacy"])("does not offer live reads for prohibitions or how-to questions in %s", async mode => {
    vi.stubEnv("MSO_MCP_CATALOG_MODE", mode);
    for (const text of [
      "Jangan tampilkan isi file catatan.md.", "Jelaskan cara cek status browser",
      "Tolong jangan periksa status peramban.", "Jangan ambil tangkapan layar.",
      "Do not read the file notes.md.", "Explain how to check browser status.",
      "Please don't check browser status.", "Jangan baca berkas /demo/privat.txt.",
    ]) {
      const result = await select(text);
      expect(result.selectedNames, text).toEqual([]);
      expect(result.fallbackUsed, text).toBe(false);
    }
    const browser = mode === "v3" ? "mso_browser" : "browser_status";
    for (const text of ["Jangan lupa cek status browser.", "Apakah peramban belum siap?",
      "Jelaskan hasilnya lalu cek status browser saat ini."]) {
      expect((await select(text)).selectedNames, text).toContain(browser);
    }
    expect((await select("Jangan cek browser, bacakan berkas /tmp/demo.txt")).selectedNames)
      .toContain(mode === "v3" ? "mso_terminal" : "fs_read");
    expect(calls).not.toHaveBeenCalled();
  });

  it("rejects unknown and inherited actions and respects disabled legacy calls", async () => {
    vi.stubEnv("MSO_MCP_ALLOW_LEGACY_CALLS", "0");
    expect((await post("mso_browser", {action:"constructor"})).status).toBe(400);
    expect((await post("mso_browser", {})).status).toBe(400);
    expect((await post("browser_status", {})).status).toBe(404);
    expect(calls).not.toHaveBeenCalled();
    expect((await post("mso_browser", {action:"status"})).status).toBe(200);
  });

  it("requires an exact approved digest for the actual scope of a mixed domain", async () => {
    vi.stubEnv("OS_MCP_MAX_SCOPE","exec");
    const name = "mso_browser", input = {action:"power",on:true};
    const domain = (await list()).find((t:{name:string}) => t.name === name);
    expect(domain.approvalRequired).toBe(true);
    expect(toolForCall(domain, {action:"status"}).scope).toBe("read");
    expect(toolForCall(domain, input).scope).toBe("exec");
    expect(toolForCall(domain, {action:"unknown"})).toBeUndefined();
    expect((await post(name, input)).status).toBe(409);
    const other = canonicalAgentApproval(name, {action:"status"}).digest;
    expect((await post(name, input, other)).status).toBe(409);
    expect(calls).not.toHaveBeenCalled();
    expect((await post(name, input, canonicalAgentApproval(name, input).digest)).status).toBe(200);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it.each(["v3", "legacy"])("keeps compound intents and A2A task status under %s", async mode => {
    vi.stubEnv("MSO_MCP_CATALOG_MODE", mode);
    const mixed = await select("Daftar proyek dan cek status browser");
    expect(mixed.selectedNames).toEqual(expect.arrayContaining(mode === "legacy" ?
      ["projects_list","browser_status"] : ["mso_project","mso_browser"]));
    const status = await select("Cek status tugas A2A 123 di agen Raka");
    if (mode === "legacy") {
      expect(status.selectedNames).toContain("a2a_task_get");
      expect((await post("browser_status", {})).status).toBe(200);
    } else {
      const domain = status.tools.find((t:{name:string}) => t.name === "mso_a2a");
      expect(domain.inputSchema.properties.action.enum).toContain("task_get");
      expect(domain.inputSchema.properties.action.enum).not.toContain("send");
    }
  });
});
