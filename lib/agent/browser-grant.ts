import { randomUUID } from "node:crypto";
import { BROWSER_GRANT_ACTIONS, type BrowserControl, type BrowserGrant, type BrowserGrantAction } from "@/lib/contracts/agent-browser";
import { resolveProjectHint } from "@/lib/host/projects-api";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { readWorkflowJson, removeWorkflowFile, writeWorkflowFile } from "@/lib/workflow/private-file";
import { AgentProfileError, profileFields, profileObject, profileRevision, profileText } from "./profile-schema";
import { agentProfileFile } from "./profile-storage";
import { requireAgentProfile } from "./profile-store";

type Store = { version: 1; owner: string; grants: BrowserGrant[] };
const MAX_BYTES = 512 * 1024, MAX_STATE_BYTES = 128 * 1024;
// Beside the profile store, so the same path rules keep it away from generic file tools.
const sibling = (principal: string, suffix: string) => agentProfileFile(principal).replace(/\.json$/, `.${suffix}.json`);
const grantFile = (principal: string) => sibling(principal, "browser");
const stateFile = (principal: string, id: string) => sibling(principal, `browser-state-${id}`);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

async function read(principal: string): Promise<Store> {
  try {
    const store = await readWorkflowJson(grantFile(principal), MAX_BYTES, "browser grant store") as Store;
    if (store.version !== 1 || store.owner !== principal || !Array.isArray(store.grants)) throw new AgentProfileError("invalid_browser_grant_store", 500);
    return store;
  } catch (error) {
    if (missing(error)) return { version: 1, owner: principal, grants: [] };
    throw error;
  }
}

function change<T>(principal: string, apply: (store: Store) => Promise<T> | T): Promise<T> {
  return withSecurityStoreLock(grantFile(principal), async () => {
    const store = await read(principal), result = await apply(store);
    await writeWorkflowFile(grantFile(principal), JSON.stringify(store));
    return result;
  });
}

function parseStartUrl(raw: unknown): string {
  let url: URL;
  try { url = new URL(profileText(raw, "browser_url", 2048)); } catch { throw new AgentProfileError("invalid_browser_url"); }
  const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) throw new AgentProfileError("invalid_browser_url");
  url.hash = "";
  return url.href;
}

function parseControls(raw: unknown, actions: BrowserGrantAction[]): Record<string, BrowserControl> {
  const rows = Object.entries(profileObject(raw ?? {}));
  if (rows.length > 32) throw new AgentProfileError("invalid_browser_controls");
  return Object.fromEntries(rows.map(([key, value]) => {
    const row = profileObject(value); profileFields(row, ["role", "name", "action"]);
    const { role, action } = row;
    const matches = (action === "click" && (role === "button" || role === "link")) || (action === "type" && role === "textbox");
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(key) || !matches || !actions.includes(action)) throw new AgentProfileError("invalid_browser_controls");
    return [key, { role, action, name: profileText(row.name, "browser_control", 128) } as BrowserControl];
  }));
}

export const grantExpired = (grant: BrowserGrant) => !(Date.parse(grant.expiresAt) > Date.now());
export const listBrowserGrants = async (principal: string) => (await read(principal)).grants;

/** A new grant always replaces the profile's previous one, with a new identity and no kept storage. */
export async function createBrowserGrant(principal: string, input: Record<string, unknown>): Promise<{ grant: BrowserGrant; replaced?: string }> {
  profileFields(input, ["action", "profileId", "profileRevision", "project", "startUrl", "actions", "controls", "keepState", "minutes"]);
  const profile = await requireAgentProfile(principal, profileText(input.profileId, "id", 80), profileRevision(input.profileRevision));
  if (profile.config.runtime !== "mso-readonly") throw new AgentProfileError("browser_runtime_unsupported", 422);
  const actions = input.actions ?? [];
  if (!Array.isArray(actions) || new Set(actions).size !== actions.length || actions.some((row) => !BROWSER_GRANT_ACTIONS.includes(row))) throw new AgentProfileError("invalid_browser_actions");
  const minutes = input.minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw new AgentProfileError("invalid_browser_minutes");
  if (input.keepState !== undefined && typeof input.keepState !== "boolean") throw new AgentProfileError("invalid_browser_keep_state");
  const project = await resolveProjectHint(profileText(input.project, "project", 200));
  if (!project || project.matchedBy === "fuzzy") throw new AgentProfileError("browser_project_not_found", 422);
  const now = Date.now();
  const grant: BrowserGrant = {
    id: randomUUID(), profileId: profile.id, profileRevision: profile.revision, project: project.id, startUrl: parseStartUrl(input.startUrl),
    actions, controls: parseControls(input.controls, actions), keepState: input.keepState === true, state: "active",
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + minutes * 60_000).toISOString(),
  };
  return change(principal, async (store) => {
    const replaced = store.grants.find((row) => row.profileId === profile.id)?.id;
    if (replaced) await dropBrowserState(principal, replaced);
    store.grants = [...store.grants.filter((row) => row.profileId !== profile.id), grant];
    return { grant, ...(replaced ? { replaced } : {}) };
  });
}

export function setBrowserGrantState(principal: string, id: string, state: BrowserGrant["state"], pausedReason?: BrowserGrant["pausedReason"]): Promise<BrowserGrant> {
  return change(principal, async (store) => {
    const grant = store.grants.find((row) => row.id === id);
    if (!grant) throw new AgentProfileError("browser_grant_not_found", 404);
    if (grant.state === "revoked" && state !== "revoked") throw new AgentProfileError("browser_grant_revoked", 409);
    if (state === "active" && grantExpired(grant)) throw new AgentProfileError("browser_grant_expired", 409);
    grant.state = state;
    delete grant.pausedReason;
    if (state === "paused" && pausedReason) grant.pausedReason = pausedReason;
    if (state === "revoked") await dropBrowserState(principal, id);
    return { ...grant };
  });
}

/** The grant as it stands now. Called before and after every step, so ending it takes effect at once. */
export async function requireBrowserGrant(principal: string, profileId: string, revision: number, id?: string): Promise<BrowserGrant> {
  const grant = (await read(principal)).grants.find((row) => row.profileId === profileId && (id === undefined || row.id === id));
  if (!grant) throw new AgentProfileError("browser_not_granted", 403);
  if (grant.state !== "active") throw new AgentProfileError(grant.state === "paused" ? "browser_paused" : "browser_grant_revoked", 403);
  if (grantExpired(grant)) throw new AgentProfileError("browser_grant_expired", 403);
  if (grant.profileRevision !== revision) throw new AgentProfileError("browser_grant_outdated", 403);
  return grant;
}

export async function readBrowserState(principal: string, id: string): Promise<unknown> {
  try { return await readWorkflowJson(stateFile(principal, id), MAX_STATE_BYTES, "browser state"); }
  catch (error) { if (missing(error)) return undefined; throw error; }
}
export async function dropBrowserState(principal: string, id: string): Promise<void> {
  await removeWorkflowFile(stateFile(principal, id)).catch((error) => { if (!missing(error)) throw error; });
}
/** Written under the grant lock, so a revoke that got there first wins. */
export function keepBrowserState(principal: string, id: string, state: unknown): Promise<void> {
  return change(principal, async (store) => {
    const grant = store.grants.find((row) => row.id === id), body = JSON.stringify(state);
    if (!grant?.keepState || grant.state !== "active" || grantExpired(grant) || Buffer.byteLength(body) > MAX_STATE_BYTES) return;
    await writeWorkflowFile(stateFile(principal, id), body);
  });
}
