import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { fetchJsonSafe, isDemoStub, isRecord } from "./assistant-threads-api.ts";

export type BrowserControlDraft = { role: "button" | "link" | "textbox"; name: string };
export type BrowserGrantDraft = {
  project: string;
  startUrl: string;
  controls: BrowserControlDraft[];
  navigate: boolean;
  keepState: boolean;
  minutes: number;
};
export type BrowserGrantRow = {
  id: string; profileId: string; profileRevision: number; project: string; startUrl: string;
  actions: string[]; controls: Record<string, BrowserControlDraft>; keepState: boolean;
  state: "active" | "paused" | "revoked"; pausedReason?: string; expiresAt: string; expired: boolean; live: boolean;
};
export type BrowserAccessResult =
  | { ok: true; available: boolean; grants: BrowserGrantRow[] }
  | { ok: false; note: string };

const PATH = "/api/v1/agent-profiles/browser";
const MESSAGES: Record<string, string> = {
  browser_unavailable: "No agent browser is set up on this host. Set OS_AGENT_BROWSER_EXECUTABLE and restart MSO.",
  browser_project_not_found: "No project matches that ID. Check the ID in Projects.",
  invalid_browser_url: "Enter a full https:// address without a username or password.",
  invalid_browser_controls: "Check the controls. Each one needs its exact visible label.",
  browser_grant_expired: "This access has expired. Grant it again.",
  browser_grant_revoked: "This access was revoked. Grant it again.",
  browser_runtime_unsupported: "Only profiles that use the built-in runtime can have a browser.",
  profile_revision_conflict: "This profile changed. Select Refresh, then try again.",
  rate_limited: "Too many changes. Wait a minute, then try again.",
};

/** The tool refers to a control by key, so each key is derived from the label and kept unique. */
export function browserGrantBody(profile: { id: string; revision: number }, draft: BrowserGrantDraft): Record<string, unknown> {
  const controls: Record<string, BrowserControlDraft & { action: "click" | "type" }> = {};
  for (const { role, name } of draft.controls.filter((row) => row.name.trim())) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || role;
    let key = base;
    for (let n = 2; key in controls; n += 1) key = `${base}-${n}`;
    controls[key] = { role, name: name.trim(), action: role === "textbox" ? "type" : "click" };
  }
  const actions = [...new Set(Object.values(controls).map((row) => row.action as string)), ...(draft.navigate ? ["navigate"] : [])];
  return { action: "grant", profileId: profile.id, profileRevision: profile.revision, project: draft.project.trim(), startUrl: draft.startUrl.trim(), actions, controls, keepState: draft.keepState, minutes: draft.minutes };
}

export async function browserAccess(
  signal: AbortSignal, body?: Record<string, unknown>, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<BrowserAccessResult> {
  const res = await fetchJsonSafe(body ? "POST" : "GET", PATH, signal, fetcher, bridge, body);
  if (!res.ok) return { ok: false, note: MESSAGES[/\((\w+)\)/.exec(res.note)?.[1] ?? ""] ?? res.note };
  if (isDemoStub(res.data)) return { ok: false, note: "Browser access is unavailable in this demo." };
  if (!isRecord(res.data) || !Array.isArray(res.data.grants)) return { ok: false, note: "Browser access could not be read." };
  return { ok: true, available: res.data.available === true, grants: res.data.grants as BrowserGrantRow[] };
}

export function browserGrantStatus(grant: BrowserGrantRow, revision: number): string {
  if (grant.state === "revoked") return "Revoked";
  if (grant.expired) return "Expired";
  if (grant.profileRevision !== revision) return "Ended by a profile edit";
  if (grant.state === "paused") return grant.pausedReason === "human_required" ? "Paused: the page needs a person" : "Paused by you";
  return grant.live ? "In use now" : "Allowed";
}
