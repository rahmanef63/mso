// Real browser through the saved-profile entry points: the owner route grants access, the run route
// starts a task, and the bounded runner calls the tool. Only the model's replies and the sign-in
// cookie are scripted. The site is a loopback fixture. This is not evidence about a deployed host.
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { BrowserToolResult } from "@/lib/contracts/agent-browser";

type Emit = (event: string, data: unknown) => void;
type Turn = { messages: Array<{ role: string; results?: Array<{ content: string }> }>; tools: Array<{ name: string }>; emit: Emit };
const model = vi.hoisted(() => ({ steps: [] as Array<Record<string, unknown>>, before: [] as Array<(() => Promise<void>) | undefined>, tools: [] as string[] }));
const device = "aaaaaaaaaaaaaaaa";
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: async () => ({ role: "owner", session: { device_id: device } }) }));
vi.mock("@/lib/auth/live-authorization", () => ({ liveSessionAuthorized: async () => true }));
vi.mock("@/lib/auth/device-store", () => ({ getApprovedDevice: async () => ({ role: "owner" }) }));
vi.mock("@/lib/host/projects-api", async (original) => ({ ...await original<object>(), resolveProjectHint: async (id: string) => ({ id, matchedBy: "id" }) }));
vi.mock("@/lib/ai/selected-model-stream", () => ({
  SelectedModelConfigError: class extends Error {}, prepareSelectedModel: async () => ({}),
  streamPreparedSelectedModel: async ({ tools, emit }: Turn) => {
    model.tools = tools.map((tool) => tool.name);
    const input = model.steps.shift(), before = model.before.shift();
    if (before) await before();
    if (input) emit("tool_use", { id: `step-${model.steps.length}`, name: "agent_browser", input }); else emit("delta", "done");
  },
}));

const root = await mkdtemp(path.join(os.tmpdir(), "mso-browser-real-"));
Object.assign(process.env, { OS_AGENT_PROFILES_DIR: path.join(root, "profiles"), OS_AGENT_SESSIONS_DIR: path.join(root, "sessions"), OS_AUDIT_LOG: path.join(root, "audit.log") });
process.env.OS_AGENT_BROWSER_EXECUTABLE ??= process.env.MSO_QA_BROWSER_EXECUTABLE;
const profiles = await import("@/app/api/v1/agent-profiles/route");
const runs = await import("@/app/api/v1/agent-profiles/run/route");
const access = await import("@/app/api/v1/agent-profiles/browser/route");
const { getAgentSession } = await import("@/lib/agent/session-store");

let site: Server, origin: string, hanging: ServerResponse | undefined;
const saved: string[] = [], cookies: string[] = [];
beforeAll(async () => {
  site = createServer((request, response) => {
    if (request.headers.cookie) cookies.push(request.headers.cookie);
    if (request.url === "/hang") { hanging = response; return undefined; }
    if (request.url?.startsWith("/saved")) { saved.push(request.url); return response.end("ok"); }
    response.setHeader("content-type", "text/html");
    if (request.url === "/login") return response.end('<label>Password<input type="password"></label>');
    response.end(`<main><p id=out data-mso-agent-observe></p><p>private text outside the region</p><button>Save</button><script>
      document.cookie = "marker=fixture"; const out = document.querySelector("#out"), read = () => Number(localStorage.saves ?? 0);
      out.textContent = "Saves " + read();
      document.querySelector("button").onclick = () => { localStorage.saves = read() + 1; out.textContent = "Saves " + read(); fetch("/saved?" + read()); };
    </script></main>`);
    return undefined;
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
afterAll(async () => { site.closeAllConnections(); site.close(); await rm(root, { recursive: true, force: true }); });

const post = async (route: { POST: (request: Request) => Promise<Response> }, body: unknown) => {
  const response = await route.POST(new Request("https://mso.invalid/api", { method: "POST", body: JSON.stringify(body) }));
  const json = await response.json();
  if (!response.ok) throw new Error(json.error);
  return json;
};
async function createProfile(name: string): Promise<string> {
  const { store } = await (await profiles.GET()).json();
  const next = await post(profiles, { action: "create", expectedRevision: store.revision, reason: "fixture", config: { name, avatar: "", instructions: "", runtime: "mso-readonly", model: { provider: "fixture", model: "fixture" }, tools: [] } });
  return next.store.profiles.at(-1).id;
}
const grant = async (profileId: string, extra: Record<string, unknown> = {}): Promise<string> => {
  const body = await post(access, { action: "grant", profileId, profileRevision: 1, project: "fixture", startUrl: `${origin}/`, actions: ["click", "navigate"], controls: { save: { role: "button", name: "Save", action: "click" } }, minutes: 5, ...extra });
  return body.grants.find((row: { profileId: string }) => row.profileId === profileId).id;
};
/** Runs one task whose model takes these steps, and returns what the tool told it. */
async function task(profileId: string, steps: Array<Record<string, unknown>>, before: typeof model.before = []): Promise<BrowserToolResult[]> {
  model.steps = [...steps]; model.before = [...before];
  const { runId } = await post(runs, { profileId, profileRevision: 1, prompt: "Use the page" });
  const session = JSON.stringify(await getAgentSession(`web:${device}`, runId));
  const { history } = JSON.parse(session) as { history: Turn["messages"] };
  return history.flatMap((row) => row.results ?? []).map((row) => JSON.parse(row.content) as BrowserToolResult);
}
const open = { op: "open" }, save = { op: "click", target: "save" };
const leftovers = async () => (await readdir(os.tmpdir())).filter((name) => name.startsWith("mso-agent-browser-") && !name.endsWith("vite"));

it("offers no browser to a profile without a grant", async () => {
  await task(await createProfile("No grant"), []);
  expect(model.tools).toEqual([]);
});

it("acts on the real page, keeps two profiles apart and restores only its own storage", async () => {
  const a = await createProfile("A"), b = await createProfile("B");
  await grant(a, { keepState: true }); await grant(b);
  expect(await task(a, [open, save, save])).toEqual([
    { ok: true, text: "Saves 0", targets: ["save"] }, { ok: true, outcome: "applied", text: "Saves 1", targets: ["save"] }, { ok: true, outcome: "applied", text: "Saves 2", targets: ["save"] },
  ]);
  expect(await task(b, [open, save])).toMatchObject([{ text: "Saves 0" }, { text: "Saves 1" }]);
  expect(await task(a, [open])).toMatchObject([{ text: "Saves 2" }]);
  expect(await task(b, [open])).toMatchObject([{ text: "Saves 0" }]);
  expect(saved).toEqual(["/saved?1", "/saved?2", "/saved?1"]);
  expect(cookies).toEqual([]);
  expect(await leftovers()).toEqual([]);
});

it("keeps the page inside the approved origin", async () => {
  const id = await createProfile("Origin"); await grant(id);
  expect(await task(id, [open, { op: "navigate", url: "http://localhost:1/" }, { op: "type", target: "save", text: "x" }])).toMatchObject([
    { ok: true }, { ok: false, error: "outside_scope", outcome: "not_started" }, { ok: false, error: "browser_action_not_granted", outcome: "not_started" },
  ]);
});

it("ends an action in progress on takeover, blocks more, then resumes", async () => {
  const id = await createProfile("Takeover"), grantId = await grant(id);
  const taking = vi.waitFor(() => { if (!hanging) throw new Error("not in progress yet"); }, { timeout: 20_000 }).then(() => post(access, { action: "takeover", grantId }));
  const results = await task(id, [open, { op: "navigate", url: `${origin}/hang` }, open]);
  await taking;
  expect(results).toMatchObject([{ ok: true }, { ok: false, error: "browser_paused", outcome: "unknown" }, { ok: false, error: "browser_paused", outcome: "not_started" }]);
  await post(access, { action: "resume", grantId });
  expect(await task(id, [open])).toMatchObject([{ ok: true, text: "Saves 0" }]);
  expect(await leftovers()).toEqual([]);
});

it("stops new work when revoked between steps", async () => {
  const id = await createProfile("Revoke"), grantId = await grant(id);
  expect(await task(id, [open, save], [undefined, async () => { await post(access, { action: "revoke", grantId }); }])).toMatchObject([{ ok: true }, { ok: false, error: "browser_grant_revoked", outcome: "not_started" }]);
  await expect(post(access, { action: "resume", grantId })).rejects.toThrow("browser_grant_revoked");
});

it("hands a sign-in page to a person", async () => {
  const id = await createProfile("Sign-in"); await grant(id, { startUrl: `${origin}/login` });
  expect(await task(id, [open, open])).toMatchObject([{ error: "human_required" }, { error: "browser_paused" }]);
});
