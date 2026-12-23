// Deep links into the integrations window: `/integrations?user=&provider=&connection=`,
// `?section=`, `?transfer=1`, `?cwd=` and the `authorized|retry`
// answer of the Google (`?google=`) and MCP (`?mcp=`) sign-in callbacks.
//
// Replaces the query handling of the compressed lib/infra/setup-browser.ts and
// connection-ui-address.ts. Reject the entire address if a supplied owner or
// folder is ambiguous. Retaining its other fields could target the default account.

import type { IntegrationsRoute, IntegrationsSection } from "./integrations-view-state.ts";

export type IntegrationsDeepLink = {
  kind: "integrations-link";
  user?: string;
  provider?: string;
  connection?: string;
  section?: IntegrationsSection;
  google?: "authorized" | "retry";
  mcp?: "authorized" | "retry";
  cwd?: string;
};

const IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const LINK_SECTIONS: Record<string, IntegrationsSection> = {
  apps: "apps", connected: "connected", owner: "owner", demo: "demo", transfer: "transfer",
  snapshots: "snapshots", composio: "composio",
  // Names the vanilla manager used for screens that now live elsewhere.
  variables: "owner", routing: "owner", "demo-users": "demo",
};

function identity(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.trim();
  return IDENTITY.test(clean) && !RESERVED.has(clean) ? clean : undefined;
}

function folder(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.startsWith("/") && value.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value) ? value : undefined;
}

function build(get: (name: string) => unknown): IntegrationsDeepLink | null {
  const link: IntegrationsDeepLink = { kind: "integrations-link" };
  const rawUser = get("user");
  const user = identity(rawUser);
  if (rawUser !== undefined && !user) return null;
  const provider = identity(get("provider"));
  const rawConnection = get("connection");
  const connection = identity(rawConnection);
  if (rawConnection !== undefined && (!connection || !provider || !user)) return null;
  const sectionName = get("section");
  const section = get("transfer") === "1" || get("transfer") === true
    ? "transfer"
    : typeof sectionName === "string" && Object.hasOwn(LINK_SECTIONS, sectionName) ? LINK_SECTIONS[sectionName] : undefined;
  const google = get("google");
  const mcp = get("mcp");
  const rawFolder = get("cwd");
  const cwd = folder(rawFolder);
  if (rawFolder !== undefined && !cwd) return null;
  if (user) link.user = user;
  if (provider) link.provider = provider;
  if (connection) link.connection = connection;
  if (section && !provider) link.section = section;
  if (google === "authorized" || google === "retry") link.google = google;
  if (mcp === "authorized" || mcp === "retry") link.mcp = mcp;
  if (cwd) link.cwd = cwd;
  return Object.keys(link).length > 1 ? link : null;
}

/** Read a link from a location search string. Repeated keys make the link ambiguous, so they are dropped. */
export function parseIntegrationsDeepLink(search: string): IntegrationsDeepLink | null {
  let params: URLSearchParams;
  try { params = new URLSearchParams(search); } catch { return null; }
  if (["user", "provider", "connection", "cwd"].some((key) => params.getAll(key).length > 1)) return null;
  return build((name) => (params.getAll(name).length === 1 ? params.get(name) : undefined));
}

/** Re-validate a link carried as a window payload, which may come back from saved layout. */
export function readIntegrationsDeepLink(payload: unknown): IntegrationsDeepLink | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const raw = payload as Record<string, unknown>;
  if (raw.kind !== "integrations-link") return null;
  return build((name) => (name === "transfer" ? (raw.section === "transfer" ? "1" : undefined) : raw[name]));
}

/** The route a link opens: its provider, else its section, else none. */
export function deepLinkRoute(link: IntegrationsDeepLink): IntegrationsRoute | null {
  if (link.provider) return { kind: "provider", providerId: link.provider };
  if (link.section) return { kind: "section", section: link.section };
  if (link.cwd) return { kind: "section", section: "demo" };
  return null;
}

/** A stable key, so one link is applied once per window even when the layout is restored. */
export function deepLinkKey(link: IntegrationsDeepLink): string {
  return JSON.stringify([link.user, link.provider, link.connection, link.section, link.google, link.mcp, link.cwd]);
}

/** What a finished or abandoned sign-in in another tab means for the owner. */
export function signInReturnNotice(link: IntegrationsDeepLink): string {
  if (link.mcp === "authorized") return "Signed in to the MCP server. Verify the connection to check its tools.";
  if (link.mcp === "retry") return "The MCP sign-in was not completed. Start it again from the connection.";
  if (link.google === "authorized") {
    return "Google authorization completed. Open the Google connection and verify API access. No property was selected automatically.";
  }
  if (link.google === "retry") {
    return "Google authorization was not completed. Retry from the connection after checking the app setup, permissions and account.";
  }
  return "";
}
