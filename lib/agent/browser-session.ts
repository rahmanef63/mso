import type { BrowserGrant, BrowserGrantView, BrowserOutcome, BrowserToolResult } from "@/lib/contracts/agent-browser";
import { agentBrowserExecutable, startAgentBrowser, type AgentBrowserProcess } from "@/lib/host/agent-browser-process";
import { audit } from "@/lib/host/audit";
import { randomUUID } from "node:crypto";
import { createBrowserGrant, dropBrowserState, grantExpired, keepBrowserState, listBrowserGrants, readBrowserState, requireBrowserGrant, setBrowserGrantState } from "./browser-grant";
import { AgentProfileError, profileFields, profileObject, profileText } from "./profile-schema";

type Live = { browser: Promise<AgentBrowserProcess>; tabId?: string; revision?: string; expiry: ReturnType<typeof setTimeout> };
type Profile = { id: string; revision: number };
const state = globalThis as typeof globalThis & { msoAgentBrowsers?: Map<string, Live> };
const live = state.msoAgentBrowsers ??= new Map<string, Live>();
const refuse = (error: string, outcome: BrowserOutcome = "not_started"): BrowserToolResult => ({ ok: false, error, outcome });
const code = (error: unknown) => error instanceof AgentProfileError ? error.message : "browser_unavailable";

/** Removes the session first, so nothing new can use it while its processes end. */
async function stopBrowser(grantId: string): Promise<void> {
  const row = live.get(grantId);
  if (!row) return;
  live.delete(grantId); clearTimeout(row.expiry);
  await row.browser.then((browser) => browser.stop(), () => undefined);
}

function openBrowser(principal: string, grant: BrowserGrant): Live {
  const running = live.get(grant.id);
  if (running) return running;
  const browser = (async () => startAgentBrowser({
    origins: [new URL(grant.startUrl).origin], controls: grant.controls,
    ...(grant.keepState ? { storageState: await readBrowserState(principal, grant.id) } : {}),
  }))();
  const expiry = setTimeout(() => { void stopBrowser(grant.id); }, Math.max(0, Date.parse(grant.expiresAt) - Date.now()));
  expiry.unref?.();
  const row: Live = { browser, expiry };
  live.set(grant.id, row);
  browser.catch(() => { if (live.get(grant.id) === row) live.delete(grant.id); clearTimeout(expiry); });
  return row;
}

type Command = { op: string } & Record<string, string>;
function command(grant: BrowserGrant, row: Live, args: Record<string, unknown>): Command {
  profileFields(args, ["op", "target", "text", "url"]);
  const op = args.op, tab = { tabId: row.tabId ?? "", revision: row.revision ?? "", id: randomUUID() };
  if (op === "open") return { op, url: grant.startUrl };
  if (op !== "observe" && op !== "click" && op !== "type" && op !== "navigate") throw new AgentProfileError("browser_operation_unsupported");
  if (op !== "observe" && !grant.actions.includes(op)) throw new AgentProfileError("browser_action_not_granted", 403);
  if (!row.tabId) throw new AgentProfileError("browser_page_not_open");
  if (op === "observe") return { op: "snapshot", tabId: row.tabId };
  if (op === "navigate") return { op, ...tab, url: profileText(args.url, "browser_url", 2048) };
  const target = profileText(args.target, "browser_target", 64);
  return op === "type" ? { op, ...tab, target, text: profileText(args.text, "browser_text", 512, true) } : { op, ...tab, target };
}

async function perform(grant: BrowserGrant, row: Live, args: Record<string, unknown>): Promise<BrowserToolResult> {
  const browser = await row.browser, next = command(grant, row, args), acts = ["click", "type", "navigate"].includes(next.op);
  if (next.op === "open" && row.tabId) {
    const seen = await browser.call({ command: { op: "snapshot", tabId: row.tabId } });
    if (seen.ok) await browser.call({ command: { op: "close", tabId: row.tabId, revision: String(seen.revision), id: randomUUID() } });
    row.tabId = row.revision = undefined;
  }
  // The page may have changed under the last reading, so a used revision is never offered twice.
  if (acts) row.revision = undefined;
  const reply = await browser.call({ command: next });
  if (!reply.ok) {
    const outcome = !acts ? "not_started" : reply.outcome === "applied" || reply.outcome === "unknown" ? reply.outcome : "not_started";
    return refuse(typeof reply.error === "string" ? reply.error : "operation_failed", outcome);
  }
  row.tabId = String(reply.tabId); row.revision = String(reply.revision);
  return { ok: true, ...(acts ? { outcome: "applied" as const } : {}), text: String(reply.text ?? ""), targets: Array.isArray(reply.targets) ? reply.targets.map(String) : [] };
}

/** One step for one saved profile. The grant is read again before and after it. */
export async function runBrowserTool(principal: string, profile: Profile, args: Record<string, unknown>): Promise<BrowserToolResult> {
  let grant: BrowserGrant, result: BrowserToolResult;
  try { grant = await requireBrowserGrant(principal, profile.id, profile.revision); } catch (error) { return refuse(code(error)); }
  if (!agentBrowserExecutable()) return refuse("browser_unavailable");
  const row = openBrowser(principal, grant);
  try {
    await row.browser;
    await requireBrowserGrant(principal, profile.id, profile.revision, grant.id);
    result = await perform(grant, row, args);
  } catch (error) { result = refuse(code(error)); }
  if (!result.ok && result.error === "human_required") {
    await setBrowserGrantState(principal, grant.id, "paused", "human_required").catch(() => undefined);
    await dropBrowserState(principal, grant.id);
  }
  // These leave no usable page behind, so the next "open" starts a fresh browser.
  if (!result.ok && ["timeout", "lease_ended", "browser_stopped"].includes(result.error)) await stopBrowser(grant.id);
  try { await requireBrowserGrant(principal, profile.id, profile.revision, grant.id); }
  catch (error) {
    await stopBrowser(grant.id);
    // What the page showed is withheld once the grant ends, but what happened to it is still reported.
    result = refuse(!result.ok && result.error === "human_required" ? result.error : code(error), result.ok ? result.outcome ?? "not_started" : result.outcome);
  }
  const op = ["open", "observe", "click", "type", "navigate"].includes(String(args.op)) ? String(args.op) : "unsupported";
  if (op !== "observe") await audit({ action: "agent.browser", actor: principal, target: profile.id, ok: result.ok, detail: result.ok ? op : `${op}: ${result.error}`, meta: { grant: grant.id, outcome: result.outcome ?? "none" } });
  return result;
}

/** A run never leaves a browser behind. Page storage is kept only if the owner chose that. */
export async function endBrowserRun(principal: string, profile: Profile): Promise<void> {
  for (const grant of (await listBrowserGrants(principal)).filter((row) => row.profileId === profile.id)) {
    const row = live.get(grant.id);
    try {
      if (row && grant.keepState && grant.state === "active") {
        const reply = await (await row.browser).call({ exportState: true });
        if (reply.ok) await keepBrowserState(principal, grant.id, reply.state);
      }
    } finally { await stopBrowser(grant.id); }
  }
}

export async function browserAccess(principal: string): Promise<{ available: boolean; grants: BrowserGrantView[] }> {
  const grants = await listBrowserGrants(principal);
  return { available: agentBrowserExecutable() !== null, grants: grants.map((grant) => ({ ...grant, expired: grantExpired(grant), live: live.has(grant.id) })) };
}

/** Owner controls. The stored state changes first, then the browser is ended. */
export async function changeBrowserAccess(principal: string, input: unknown): Promise<BrowserGrant> {
  const body = profileObject(input), action = body.action;
  let grant: BrowserGrant;
  if (action === "grant") {
    if (!agentBrowserExecutable()) throw new AgentProfileError("browser_unavailable", 409);
    const created = await createBrowserGrant(principal, body);
    if (created.replaced) await stopBrowser(created.replaced);
    grant = created.grant;
  } else if (action === "takeover" || action === "resume" || action === "revoke") {
    profileFields(body, ["action", "grantId"]);
    const id = profileText(body.grantId, "browser_grant", 64);
    grant = await setBrowserGrantState(principal, id, action === "resume" ? "active" : action === "revoke" ? "revoked" : "paused", "owner_takeover");
    if (action !== "resume") await stopBrowser(id);
  } else throw new AgentProfileError("browser_action_unsupported", 422);
  await audit({ action: "agent.browser", actor: principal, target: grant.profileId, detail: action, meta: { grant: grant.id, origin: new URL(grant.startUrl).origin, actions: grant.actions.join(","), expiresAt: grant.expiresAt } });
  return grant;
}
