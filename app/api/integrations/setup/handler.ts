import { IntegrationError } from "@/lib/infra/identity";
import { readSetupJson } from "@/lib/infra/setup-http";
import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { MSO_ORIGIN, MCP_UI_DOMAIN } from "@/lib/mcp/ui-config";
import { audit } from "@/lib/host/audit-api";
import { consumeIntegrationSetup, describeIntegrationSetup, SetupError } from "@/lib/infra/setup-capability";
import { integrationPageResponse } from "@/lib/infra/setup-page";

const BASE_HEADERS = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", Vary: "Origin" };
const SETUP_MESSAGES: Record<string, string> = {
  setup_expired_or_invalid: "This setup session has expired or already closed. Reopen secure setup to continue.",
  setup_attempts_exhausted: "You’ve used all validation attempts. Reopen secure setup to try again.",
  connection_changed_reopen_setup: "The connection changed while setup was open. Reopen secure setup to continue.",
  connection_not_found: "This connection no longer exists. Select a connection and open secure setup again.",
  invalid_fields: "Use the credential fields shown in this form. Each value must be on one line.",
  invalid_credential_format: "Check the credential fields against the examples and remove any embedded line breaks.",
  required_fields_missing: "Enter the missing credential fields.",
  enter_at_least_one_value: "Enter at least one credential field to update.",
  live_validation_unavailable: "MSO could not validate these fields. Check the settings for this authentication method and try again.",
  credential_validation_failed: "The provider could not verify the credentials. Check the credential’s type, permissions and expiry, then try again.",
};

function cors(req: MsoRequest): Record<string, string> | null {
  const origin = req.headers.get("origin");
  let local = false;
  try { const url = new URL(req.url); local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && origin === url.origin; } catch { /* not a local request */ }
  if (!origin || (![MSO_ORIGIN, MCP_UI_DOMAIN].includes(origin) && !local)) return null;
  return { ...BASE_HEADERS, "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type" };
}

export function handleGetSetup(): Response {
  return integrationPageResponse();
}

export function handleOptionsSetup(req: MsoRequest): MsoResponse {
  const headers = cors(req);
  return new MsoResponse(null, { status: headers ? 204 : 403, headers: headers ?? BASE_HEADERS });
}

export async function handlePostSetup(req: MsoRequest): Promise<Response> {
  const headers = cors(req);
  if (!headers) return MsoResponse.json({ error: "origin_not_allowed" }, { status: 403, headers: BASE_HEADERS });
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.get("authorization") ?? "");
  if (!match) return MsoResponse.json({
    error: "setup_expired_or_invalid",
    message: "MSO did not receive valid setup authorization. Reopen secure setup in MSO. If this repeats, check that the proxy forwards the Authorization header.",
  }, { status: 401, headers });
  let saving = false;
  try {
    const body = await readSetupJson(req);
    saving = body.action === "save";
    if (Object.keys(body).some(k => !["action", "values"].includes(k))) throw new SetupError("invalid_request", 400);
    if (body.action === "schema") return MsoResponse.json(await describeIntegrationSetup(match[1]), { headers });
    if (body.action !== "save") throw new SetupError("invalid_request", 400);
    const result = await consumeIntegrationSetup(match[1], body.values);
    void audit({ action: "infra.write", actor: result.principal, target: result.provider, ok: true, detail: "environment" in result ? "integration.environment-saved" : "integration.secure-setup" });
    return MsoResponse.json({ ok: true, verified: result.verified, configurationOnly: result.configurationOnly, provider: result.provider }, { headers });
  } catch (error) {
    const safe = error instanceof SetupError || error instanceof IntegrationError ? error : new SetupError("setup_unavailable", 503);
    const setup = safe instanceof SetupError ? safe : undefined;
    const target = setup?.auditTarget;
    if (saving) void audit({ action: "infra.write", actor: target?.principal, target: target?.provider, ok: false, detail: safe.code,
      ...(target ? { meta: { operation: "integration.secure-setup", user: target.user, connection: target.connection } } : {}) });
    return MsoResponse.json({
      error: safe.code,
      message: setup?.detail ?? SETUP_MESSAGES[safe.code] ?? "MSO could not save this setup. Check the credential fields or reopen secure setup and try again.",
      ...(setup?.field ? { field: setup.field } : {}),
      ...(setup?.remainingAttempts !== undefined ? { remainingAttempts: setup.remainingAttempts } : {}),
    }, { status: safe.status, headers });
  }
}
