/** What a saved profile may do in its own browser. Opening the approved page and reading it are always included. */
export const BROWSER_GRANT_ACTIONS = ["click", "type", "navigate"] as const;
export type BrowserGrantAction = (typeof BROWSER_GRANT_ACTIONS)[number];
/** One control the owner names by its accessible role and exact label. The agent refers to it by key. */
export type BrowserControl = { role: "button" | "link" | "textbox"; name: string; action: "click" | "type" };
export type BrowserGrantState = "active" | "paused" | "revoked";

export type BrowserGrant = {
  id: string;
  profileId: string;
  /** Any profile edit ends the grant, because the owner approved this revision. */
  profileRevision: number;
  project: string;
  startUrl: string;
  actions: BrowserGrantAction[];
  controls: Record<string, BrowserControl>;
  /** Keep this grant's own page storage between runs. Never cookies, never the operator's browser. */
  keepState: boolean;
  state: BrowserGrantState;
  pausedReason?: "owner_takeover" | "human_required";
  createdAt: string;
  expiresAt: string;
};
export type BrowserGrantView = BrowserGrant & { expired: boolean; live: boolean };

/** `unknown` means the action may have reached the page. Only `not_started` is safe to repeat. */
export type BrowserOutcome = "applied" | "unknown" | "not_started";
export type BrowserToolResult =
  | { ok: true; outcome?: "applied"; text: string; targets: string[] }
  | { ok: false; error: string; outcome: BrowserOutcome };
