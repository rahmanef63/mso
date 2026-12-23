import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { beginMcpAuthorization, mcpPublicOrigin } from "@/lib/infra/mcp-oauth-flow";
import { isMcpProvider } from "@/lib/infra/mcp-endpoints";
import { identity, IntegrationError, metadataOnly } from "@/lib/infra/identity";
import { readSetupJson } from "@/lib/infra/setup-http";
import { audit } from "@/lib/host/audit-api";

const headers = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function handlePostMcpStart(req: MsoRequest): Promise<Response> {
  const ctx = await getSessionContext();
  if (ctx?.role !== "owner" || !ctx.session.device_id) return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  try {
    const origin = mcpPublicOrigin();
    if (req.headers.get("origin") !== origin || req.headers.get("host")?.toLowerCase() !== new URL(origin).host) throw new IntegrationError("mcp_same_origin_required", 403);
    const body = await readSetupJson(req); metadataOnly(body);
    if (Object.keys(body).some(k => !["user", "provider", "connection"].includes(k)) || !isMcpProvider(String(body.provider))) throw new IntegrationError("invalid_mcp_request");
    const user = identity(body.user, "user"), connection = identity(body.connection, "connection"), provider = String(body.provider);
    if (!isMcpProvider(provider)) throw new IntegrationError("invalid_mcp_request");
    const flow = await beginMcpAuthorization(provider, { user, connection }, { deviceId: ctx.session.device_id, cookieScope: ctx.session.cookie_scope, cookieEpoch: ctx.session.cookie_epoch, sessionIssuedAt: ctx.session.issued_at, sessionExpiresAt: ctx.session.expires_at });
    const response = MsoResponse.json({ authorizationUrl: flow.authorizationUrl, issuer: flow.issuer, expiresIn: flow.expiresIn }, { headers });
    response.cookies.set(flow.cookieName, flow.binding, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: flow.expiresIn });
    void audit({ action: "infra.write", actor: ctx.session.device_id, target: `${user}/${provider}/${connection}`, ok: true, detail: "mcp.authorization.start" });
    return response;
  } catch (error) { return MsoResponse.json({ error: error instanceof IntegrationError ? error.code : "mcp_authorization_start_failed" }, { status: error instanceof IntegrationError ? error.status : 400, headers }); }
}
