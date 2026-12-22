// Plain module: the cockpit's router imports approve() directly from
// route.ts. There is no React Server Action transport here, so the
// "use server" directive was a no-op and is gone.

import { requireSession } from "@/lib/auth/require-session";
import { getClient, ensureClient, isAutoRegisterableClientId, storeCode, CODE_TTL_MS } from "@/lib/mcp/store";
import type { McpToolProfile } from "@/lib/mcp/tool-contract";
import { randomToken, isAllowedRedirect } from "@/lib/mcp/pkce";
import { parseScope, clampScope, mcpEnabled, type Scope } from "@/lib/mcp/scope";

export type ApprovalResult =
  | { ok: false; error: string }
  | { ok: true; revoked: true }
  | { ok: true; redirectTo: string; denied?: true };

// The consent decision is a same-origin POST handled by route.ts, so the mutation
// is same-origin by construction. Return the validated callback URL to the client
// and let the browser perform an explicit TOP-LEVEL navigation. `redirect()` inside
// a nested action is transported over a fetch; the callback can complete and
// mint a token while the visible MSO tab stays put, which is exactly what the owner
// observed with ChatGPT.
// `expectedIssuer` is the route's publicOrigin(req), the same origin the token and
// discovery endpoints use. Forwarded host headers are never consulted here: a
// client could otherwise steer the issuer a consent is bound to.
export async function approve(form: FormData, expectedIssuer = configuredIssuer()): Promise<ApprovalResult> {
  if (!mcpEnabled()) return { ok: false, error: "MCP is disabled on this server." };
  // The session cookie is the ONLY thing authorizing this. Re-checked here and not
  // inherited from the page render — a page can be cached, an action cannot.
  if (!(await requireSession("owner"))) return { ok: false, error: "Not signed in." };

  const clientId = String(form.get("client_id") ?? "");
  const redirectUri = String(form.get("redirect_uri") ?? "");
  const challenge = String(form.get("code_challenge") ?? "");
  const method = String(form.get("code_challenge_method") ?? "");
  const state = String(form.get("state") ?? "");
  const resource = String(form.get("resource") ?? "");
  const issuer = String(form.get("issuer") ?? "");
  const offlineAccess = String(form.get("offline_access") ?? "") === "1";
  const scope: Scope = clampScope(parseScope(String(form.get("scope") ?? "read")));

  if (method !== "S256" || !challenge) return { ok: false, error: "This client did not use PKCE S256, which mso requires." };
  if (!isAllowedRedirect(redirectUri)) return { ok: false, error: "The redirect target is not https (or localhost)." };
  if (!expectedIssuer || issuer !== expectedIssuer || resource !== `${expectedIssuer}/mcp`) return { ok: false, error: "OAuth resource/issuer mismatch." };

  const client = await getClient(clientId);
  if ([...form.keys()].some(key => key.startsWith("session_"))) {
    const { decideSessionConsent } = await import("./session-consent");
    return decideSessionConsent(form, client);
  }
  // An unknown but valid public client id is registered on demand here too: the
  // consent page already offered Allow for it (inert until this approval), and
  // ChatGPT's user-defined client caches its id across connects. Reserved MSO
  // principals and malformed ids still fail closed.
  if (!client && !isAutoRegisterableClientId(clientId)) {
    return { ok: false, error: "This client must register before requesting authorization." };
  }
  if (!client) {
    try { await ensureClient(clientId, [redirectUri]); }
    catch (error) {
      if (error instanceof Error && error.message === "MCP client registration capacity reached") return { ok: false, error: "Too many clients are waiting for approval. Try again in an hour." };
      throw error;
    }
    return approveRegistered({ clientId, redirectUri, challenge, state, scope, resource, issuer, offlineAccess, profile: "full" });
  }
  if (!client.redirectUris.includes(redirectUri)) {
    return { ok: false, error: "That redirect target is not registered for this client." };
  }

  return approveRegistered({ clientId, redirectUri, challenge, state, scope, resource, issuer, offlineAccess, profile: client.profile });
}

async function approveRegistered(input: {
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  scope: Scope;
  resource: string;
  issuer: string;
  offlineAccess: boolean;
  profile?: McpToolProfile;
}): Promise<ApprovalResult> {
  const code = randomToken("mso_code_");
  await storeCode(code, {
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    codeChallenge: input.challenge,
    scope: input.scope,
    resource: input.resource,
    profile: input.profile,
    offlineAccess: input.offlineAccess,
    expiresAt: Date.now() + CODE_TTL_MS,
  });

  const dest = new URL(input.redirectUri);
  dest.searchParams.set("code", code);
  if (input.state) dest.searchParams.set("state", input.state);
  dest.searchParams.set("iss", input.issuer);
  return { ok: true, redirectTo: dest.toString() };
}

function configuredIssuer(): string {
  try { return new URL(process.env.OS_PUBLIC_ORIGIN?.trim() ?? "").origin; } catch { return ""; }
}
