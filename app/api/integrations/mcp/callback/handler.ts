import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { completeMcpAuthorization, mcpFlowCookie, mcpPublicOrigin } from "@/lib/infra/mcp-oauth-flow";
import { connectionAddressPath } from "@/lib/infra/connection-address";

const headers = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function handleGetMcpCallback(req: MsoRequest): Promise<Response> {
  let origin: string;
  try { origin = mcpPublicOrigin(); } catch { return MsoResponse.json({ error: "public_https_origin_required" }, { status: 409, headers }); }
  if (req.headers.get("host")?.toLowerCase() !== new URL(origin).host) return MsoResponse.json({ error: "invalid_mcp_callback" }, { status: 400, headers });
  const params = req.msoUrl.searchParams, state = params.get("state") || "", validState = /^[A-Za-z0-9_-]{43}$/.test(state);
  let destination = "/integrations?mcp=retry";
  try {
    if (!validState || ["state", "code", "error", "iss"].some((key) => params.getAll(key).length > 1) || (params.has("code") && params.has("error"))) throw new Error();
    const cookies = req.cookies.getAll(mcpFlowCookie(state));
    if (cookies.length !== 1) throw new Error();
    const connected = await completeMcpAuthorization({ state, binding: cookies[0].value, code: params.get("code") ?? undefined, iss: params.get("iss") ?? undefined, denied: params.has("error") });
    destination = connectionAddressPath({ provider: connected.provider, user: connected.user, connection: connected.connection }) + "&mcp=authorized";
  } catch { /* Nothing the other server sent is reflected or logged. */ }
  const response = MsoResponse.redirect(origin + destination, { status: 303, headers });
  if (validState) response.cookies.set(mcpFlowCookie(state), "", { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 0 });
  return response;
}
