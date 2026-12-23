import { safeProviderFetch } from "@/lib/host/ssrf";
import { IntegrationError } from "./identity";

const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 15_000;
type Json = Record<string, unknown>;
const fail = (code: string, status = 502) => new IntegrationError(code, status);
const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 4096 ? value : null);

function httpsUrl(raw: unknown): URL | null {
  try {
    const url = new URL(text(raw) ?? "");
    return url.protocol === "https:" && !url.username && !url.password && !url.hash ? url : null;
  } catch { return null; }
}

/** A bounded JSON request to one exact address. Redirects are not followed. */
async function json(url: URL | string, init: RequestInit = {}): Promise<{ status: number; data: Json }> {
  let response: Response;
  const chunks: Uint8Array[] = [];
  try {
    response = await safeProviderFetch(url, { ...init, headers: { accept: "application/json", ...init.headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let size = 0;
    if (response.body) for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new Error("too large");
      chunks.push(chunk);
    }
  } catch { throw fail("mcp_oauth_unavailable"); }
  let data: unknown;
  try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { data = null; }
  return { status: response.status, data: data && typeof data === "object" && !Array.isArray(data) ? data as Json : {} };
}

const wellKnown = (base: URL, name: string) => `${base.origin}/.well-known/${name}${base.pathname === "/" ? "" : base.pathname.replace(/\/$/, "")}`;

/** RFC 9728: ask the MCP server which authorization server protects it. */
async function protectedResource(endpoint: string): Promise<{ issuer: string; scope: string }> {
  const target = new URL(endpoint);
  let hinted: URL | null = null, scope = "";
  try {
    const probe = await safeProviderFetch(endpoint, {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "mso", version: "1" } } }),
    });
    const challenge = probe.status === 401 ? probe.headers.get("www-authenticate") ?? "" : "";
    await probe.body?.cancel().catch(() => undefined);
    hinted = httpsUrl(/resource_metadata="([^"]{1,2048})"/i.exec(challenge)?.[1]);
    scope = /(?:^|[\s,])scope="([^"]{1,2048})"/i.exec(challenge)?.[1] ?? "";
  } catch { throw fail("mcp_oauth_unavailable"); }
  const candidates = [...new Set([...(hinted?.origin === target.origin ? [hinted.href] : []), wellKnown(target, "oauth-protected-resource"), `${target.origin}/.well-known/oauth-protected-resource`])];
  for (const candidate of candidates) {
    const { status, data } = await json(candidate);
    if (status !== 200) continue;
    const resource = httpsUrl(data.resource), issuer = Array.isArray(data.authorization_servers) ? httpsUrl(data.authorization_servers[0]) : null;
    // A document about another resource must not steer this connection's sign-in.
    if (!resource || resource.origin !== target.origin || !`${target.pathname}/`.startsWith(resource.pathname.replace(/\/?$/, "/")) || !issuer) throw fail("mcp_oauth_metadata_invalid");
    const listed = Array.isArray(data.scopes_supported) ? data.scopes_supported.filter((item): item is string => typeof item === "string").join(" ") : "";
    return { issuer: String((data.authorization_servers as unknown[])[0]), scope: scope || listed };
  }
  // Servers built before RFC 9728 act as their own authorization server.
  return { issuer: target.origin, scope };
}

export type McpAuthorizationServer = {
  issuer: string; authorizationEndpoint: string; tokenEndpoint: string; registrationEndpoint: string | null;
  acceptsMetadataDocument: boolean; issRequired: boolean; scope: string;
};

export async function discoverMcpAuthorization(endpoint: string): Promise<McpAuthorizationServer> {
  const { issuer, scope } = await protectedResource(endpoint);
  const base = httpsUrl(issuer);
  if (!base) throw fail("mcp_oauth_metadata_invalid");
  const path = base.pathname === "/" ? "" : base.pathname.replace(/\/$/, "");
  for (const candidate of [...new Set([wellKnown(base, "oauth-authorization-server"), wellKnown(base, "openid-configuration"), `${base.origin}${path}/.well-known/openid-configuration`])]) {
    const { status, data } = await json(candidate);
    if (status !== 200) continue;
    const authorization = httpsUrl(data.authorization_endpoint), token = httpsUrl(data.token_endpoint), registration = httpsUrl(data.registration_endpoint);
    if (text(data.issuer)?.replace(/\/$/, "") !== issuer.replace(/\/$/, "") || !authorization || !token) throw fail("mcp_oauth_metadata_invalid");
    if (!Array.isArray(data.code_challenge_methods_supported) || !data.code_challenge_methods_supported.includes("S256")) throw fail("mcp_oauth_pkce_required", 409);
    const offline = Array.isArray(data.scopes_supported) && data.scopes_supported.includes("offline_access") && !scope.split(" ").includes("offline_access");
    return {
      issuer: String(data.issuer), authorizationEndpoint: authorization.href, tokenEndpoint: token.href, registrationEndpoint: registration?.href ?? null,
      acceptsMetadataDocument: data.client_id_metadata_document_supported === true,
      issRequired: data.authorization_response_iss_parameter_supported === true,
      scope: [scope, offline ? "offline_access" : ""].filter(Boolean).join(" "),
    };
  }
  throw fail("mcp_oauth_not_supported", 409);
}

/** RFC 7591, for servers that do not read client metadata documents. */
export async function registerMcpClient(endpoint: string, metadata: Json): Promise<string> {
  const { status, data } = await json(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(metadata) });
  const id = text(data.client_id);
  // MSO registers as a public client. A server that insists on a client secret is not supported.
  if (![200, 201].includes(status) || !id || data.client_secret) throw fail("mcp_oauth_registration_refused", 409);
  return id;
}

export type McpTokens = { accessToken: string; refreshToken: string | null; expiresAt: number | null; scope: string | null };

export async function requestMcpTokens(tokenEndpoint: string, params: Record<string, string>): Promise<McpTokens> {
  const { status, data } = await json(tokenEndpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });
  if (status !== 200) throw data.error === "invalid_grant" ? fail("mcp_reauthorization_required", 401) : fail("mcp_oauth_token_refused");
  const token = (value: unknown) => typeof value === "string" && value.length >= 8 && value.length <= 16_384 && !/[^\x21-\x7e]/.test(value) ? value : null;
  const accessToken = token(data.access_token), refreshToken = data.refresh_token === undefined ? null : token(data.refresh_token);
  if (!accessToken || String(data.token_type).toLowerCase() !== "bearer" || (data.refresh_token !== undefined && !refreshToken)) throw fail("mcp_oauth_token_invalid");
  const seconds = Number(data.expires_in);
  return { accessToken, refreshToken, expiresAt: Number.isFinite(seconds) && seconds > 0 ? Date.now() + Math.min(seconds, 31_536_000) * 1000 : null, scope: text(data.scope) };
}
