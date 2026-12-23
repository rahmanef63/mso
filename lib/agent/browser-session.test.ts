// Grants, stops and outcomes, with the browser process replaced. The real browser runs in
// scripts/e2e/agent-browser-profile-real.ts.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentBrowserReply } from "@/lib/host/agent-browser-process";

const mock = vi.hoisted(() => ({ start: vi.fn(), call: vi.fn(), stop: vi.fn(), audit: vi.fn(), available: true }));
vi.mock("@/lib/host/agent-browser-process", () => ({ startAgentBrowser: mock.start, agentBrowserExecutable: () => mock.available ? { path: "/fixture", engine: "chromium" } : null }));
vi.mock("@/lib/host/audit", () => ({ audit: mock.audit }));
vi.mock("@/lib/host/projects-api", () => ({ resolveProjectHint: async (id: string) => id === "fixture-project" ? { id, matchedBy: "id" } : null }));
const { mutateAgentProfiles } = await import("./profile-store");
const { browserAccess, changeBrowserAccess, endBrowserRun, runBrowserTool } = await import("./browser-session");

const owner = "web:aaaaaaaaaaaaaaaa";
const config = { name: "Tester", avatar: "", instructions: "", runtime: "mso-readonly", model: { provider: "fixture", model: "fixture" }, tools: [] };
const page = (n: number): AgentBrowserReply => ({ ok: true, tabId: "tab", revision: `rev-${n}`, text: `Saved ${n}`, targets: ["save"] });
let root: string, profile: { id: string; revision: number };
const request = (extra: Record<string, unknown> = {}) => ({
  action: "grant", profileId: profile.id, profileRevision: profile.revision, project: "fixture-project", startUrl: "https://fixture.example/app",
  actions: ["click"], controls: { save: { role: "button", name: "Save", action: "click" } }, minutes: 10, ...extra,
});
const storeFile = async () => path.join(root, (await readdir(root)).find((name) => name.endsWith(".browser.json"))!);

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "mso-browser-grant-")); vi.stubEnv("OS_AGENT_PROFILES_DIR", root);
  mock.available = true;
  for (const fn of [mock.start, mock.call, mock.stop, mock.audit]) fn.mockReset();
  let n = 0;
  mock.call.mockImplementation(async (message: Record<string, unknown>) => message.exportState ? { ok: true, state: { cookies: [], origins: [] } } : page(++n));
  mock.start.mockImplementation(async () => ({ call: mock.call, stop: mock.stop }));
  profile = (await mutateAgentProfiles(owner, { action: "create", expectedRevision: 0, config, reason: "fixture" })).profiles[0]!;
});
afterEach(async () => { await endBrowserRun(owner, profile); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });
const step = (op: string, extra: Record<string, unknown> = {}) => runBrowserTool(owner, profile, { op, ...extra });

describe("browser grants", () => {
  it("is off until the owner grants it, and needs a configured browser", async () => {
    expect(await step("open")).toEqual({ ok: false, error: "browser_not_granted", outcome: "not_started" });
    mock.available = false;
    await expect(changeBrowserAccess(owner, request())).rejects.toThrow("browser_unavailable");
    expect((await browserAccess(owner)).available).toBe(false);
    expect(mock.start).not.toHaveBeenCalled();
  });

  it.each([
    [{ project: "other" }, "browser_project_not_found"], [{ startUrl: "http://fixture.example" }, "invalid_browser_url"], [{ startUrl: "file:///etc/passwd" }, "invalid_browser_url"],
    [{ startUrl: "https://user:pw@fixture.example" }, "invalid_browser_url"], [{ actions: ["script"] }, "invalid_browser_actions"], [{ minutes: 0 }, "invalid_browser_minutes"], [{ minutes: 5000 }, "invalid_browser_minutes"],
    [{ controls: { save: { role: "textbox", name: "Save", action: "type" } } }, "invalid_browser_controls"], [{ debugPort: 9222 }, "unsupported_profile_field"], [{ profileRevision: 2 }, "profile_revision_conflict"],
  ])("refuses %j", async (extra, error) => {
    await expect(changeBrowserAccess(owner, request(extra))).rejects.toThrow(error);
  });

  it("opens the approved page, acts once and reports what is visible", async () => {
    await changeBrowserAccess(owner, request());
    expect(await step("open")).toEqual({ ok: true, text: "Saved 1", targets: ["save"] });
    expect(mock.start).toHaveBeenCalledWith({ origins: ["https://fixture.example"], controls: request().controls });
    expect(await step("click", { target: "save" })).toEqual({ ok: true, outcome: "applied", text: "Saved 2", targets: ["save"] });
    expect(mock.call).toHaveBeenLastCalledWith({ command: expect.objectContaining({ op: "click", target: "save", revision: "rev-1" }) });
    expect(await step("navigate", { url: "https://fixture.example/x" })).toMatchObject({ error: "browser_action_not_granted", outcome: "not_started" });
    expect(await step("click", { target: "save", script: "alert(1)" })).toMatchObject({ error: "unsupported_profile_field" });
    expect(mock.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "agent.browser", actor: owner, detail: "click", ok: true }));
  });

  it("belongs to one owner and one profile revision", async () => {
    await changeBrowserAccess(owner, request());
    expect(await runBrowserTool("web:bbbbbbbbbbbbbbbb", profile, { op: "open" })).toMatchObject({ error: "browser_not_granted" });
    const edited = await mutateAgentProfiles(owner, { action: "edit", expectedRevision: 1, id: profile.id, profileRevision: 1, config: { ...config, instructions: "changed" }, reason: "fixture" });
    expect(await runBrowserTool(owner, edited.profiles[0]!, { op: "open" })).toMatchObject({ error: "browser_grant_outdated" });
  });
});

describe("stopping", () => {
  it.each(["takeover", "revoke"])("ends an action in progress on %s and reports it as unknown", async (action) => {
    const { id: grantId } = await changeBrowserAccess(owner, request());
    await step("open");
    let release!: (reply: AgentBrowserReply) => void;
    mock.call.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    mock.stop.mockImplementation(async () => release({ ok: false, error: "browser_stopped", outcome: "unknown" }));
    const click = step("click", { target: "save" });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await changeBrowserAccess(owner, { action, grantId });
    const error = action === "takeover" ? "browser_paused" : "browser_grant_revoked";
    expect(await click).toEqual({ ok: false, error, outcome: "unknown" });
    expect(mock.stop).toHaveBeenCalledTimes(1);
    expect(await step("open")).toEqual({ ok: false, error, outcome: "not_started" });
    expect(mock.start).toHaveBeenCalledTimes(1);
  });

  it("still says an action was applied when the grant ended right after it", async () => {
    const { id: grantId } = await changeBrowserAccess(owner, request());
    await step("open");
    mock.call.mockImplementationOnce(async () => { await changeBrowserAccess(owner, { action: "revoke", grantId }); return page(9); });
    expect(await step("click", { target: "save" })).toEqual({ ok: false, error: "browser_grant_revoked", outcome: "applied" });
  });

  it("resumes with a fresh browser, but never after a revoke or expiry", async () => {
    const { id: grantId } = await changeBrowserAccess(owner, request());
    await step("open");
    await changeBrowserAccess(owner, { action: "takeover", grantId });
    await changeBrowserAccess(owner, { action: "resume", grantId });
    expect(await step("open")).toMatchObject({ ok: true });
    expect(mock.start).toHaveBeenCalledTimes(2);
    const file = await storeFile(), store = JSON.parse(await readFile(file, "utf8"));
    store.grants[0].expiresAt = new Date(Date.now() - 1000).toISOString();
    await writeFile(file, JSON.stringify(store));
    expect(await step("observe")).toMatchObject({ error: "browser_grant_expired" });
    await expect(changeBrowserAccess(owner, { action: "resume", grantId })).rejects.toThrow("browser_grant_expired");
    await changeBrowserAccess(owner, { action: "revoke", grantId });
    await expect(changeBrowserAccess(owner, { action: "resume", grantId })).rejects.toThrow("browser_grant_revoked");
  });

  it("pauses for a person at a sign-in and drops kept storage", async () => {
    await changeBrowserAccess(owner, request({ keepState: true }));
    await step("open"); await endBrowserRun(owner, profile);
    expect((await readdir(root)).filter((name) => name.includes("browser-state"))).toHaveLength(1);
    mock.call.mockResolvedValueOnce({ ok: false, error: "human_required", outcome: "not_started" });
    expect(await step("open")).toEqual({ ok: false, error: "human_required", outcome: "not_started" });
    expect((await browserAccess(owner)).grants[0]).toMatchObject({ state: "paused", pausedReason: "human_required", live: false });
    expect((await readdir(root)).filter((name) => name.includes("browser-state"))).toHaveLength(0);
  });
});

it("keeps page storage only when chosen, and a new grant starts empty", async () => {
  await changeBrowserAccess(owner, request());
  await step("open"); await endBrowserRun(owner, profile);
  expect(mock.call).not.toHaveBeenCalledWith({ exportState: true });
  await changeBrowserAccess(owner, request({ keepState: true }));
  await step("open"); await endBrowserRun(owner, profile);
  await step("open");
  expect(mock.start).toHaveBeenLastCalledWith(expect.objectContaining({ storageState: { cookies: [], origins: [] } }));
  await changeBrowserAccess(owner, request({ keepState: true }));
  await step("open");
  expect(mock.start).toHaveBeenLastCalledWith(expect.objectContaining({ storageState: undefined }));
});
