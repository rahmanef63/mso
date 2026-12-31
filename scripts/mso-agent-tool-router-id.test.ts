import { expect, it } from "vitest";
import { selectToolsForTurn } from "./mso-agent-tool-router.mjs";

const tools = ["fs_read", "skills_search", "skills_read", "agent_sessions_list", "apps_list", "apps_logs",
  "browser_status", "project_capabilities", "projects_list", "project_memory_search", "a2a_agents_list",
  "a2a_agent_discover"].map(name => ({ name, scope: "read" }));
const user = (text: string) => ({role: "user", text});
const route = (text: string) => selectToolsForTurn(tools, [user(text)]);

it.each([
  ["Bacakan berkas petunjuk", ["fs_read"]],
  ["Periksa log layanan kalender", ["apps_list", "apps_logs"]],
  ["Apakah peramban aktif?", ["browser_status"]],
  ["Tampilkan sesi agen", ["agent_sessions_list"]],
  ["Apa saja alat MCP di proyek ini?", ["project_capabilities"]],
  ["Cari riwayat keputusan proyek", ["project_memory_search"]],
  ["Cari agen mitra dan kemampuannya", ["a2a_agents_list", "a2a_agent_discover"]],
  ["Makasih!", []],
] as const)("keeps a small authorized pack for %s", (text, names) => {
  expect(route(text).selectedNames).toEqual(names);
  expect(route(text).fallbackUsed).toBe(false);
});

it("keeps explicit tools, discovery, follow-ups, actions and disabled scopes on the existing path", () => {
  expect(route("Bacakan berkas dan projects_list").selectedNames).toContain("projects_list");
  expect(route("Tulis pantun lalu periksa server").routeIds).not.toContain("conversation");
  expect(route("Hapus sesi agen aktif").routeIds).not.toContain("session-resume");
  const q = user("Apakah peramban aktif?");
  const history = [{role: "tool", text: "projects_list"}, q];
  expect(selectToolsForTurn(tools, history).selectedNames).toContain("projects_list");
  expect(selectToolsForTurn(tools, [q], {id: "skill"}).routeIds).toContain("skills");
  expect(selectToolsForTurn([], [q]).selectedNames).toEqual([]);
  expect(selectToolsForTurn([{name: "browser_status", scope: "exec"}], [q]).routeIds).not.toContain("browser");
  expect(route("Apakah peramban aktif? " + "x".repeat(512)).routeIds).not.toContain("browser");
});
