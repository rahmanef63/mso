// MCP connections that sign in with OAuth: what the connection snapshot says about them,
// and the check on the sign-in address. Pure validators with no imports.

/** What the server says about one MCP sign-in. Never a token. */
export type McpSignInInfo = { signedIn: boolean; issuer: string | null; permissions: string[] };

export function readMcpSignIn(raw: unknown): McpSignInInfo | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const info = raw as Record<string, unknown>;
  return {
    signedIn: info.signedIn === true,
    issuer: typeof info.issuer === "string" && info.issuer ? info.issuer : null,
    permissions: Array.isArray(info.permissions) ? info.permissions.filter((item): item is string => typeof item === "string").slice(0, 60) : [],
  };
}

/**
 * The sign-in page of a custom server can be anywhere, so its host is shown to the owner
 * before they open it. It must be a plain HTTPS address that carries MSO's own request.
 */
export function mcpSignInUrl(raw: unknown): { href: string; host: string } | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || !url.searchParams.get("state") || url.searchParams.get("code_challenge_method") !== "S256") return null;
  return { href: url.href, host: url.host };
}
