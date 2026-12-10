import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { liveSessionAuthorized } from "@/lib/auth/live-authorization";
import { readSetupJson } from "@/lib/infra/setup-http";
import { queryIntegrationAction, manageIntegrationAction, executeIntegrationAction } from "@/lib/infra/connection-dispatch";
import { DemoCredentialError, revealSecret } from "@/lib/infra/demo-credentials";
import { IntegrationError } from "@/lib/infra/identity";
import { audit } from "@/lib/host/audit-api";

// Reveal is the only mode whose body carries a stored secret value, so it gets its
// own stricter headers. Nothing else in this route may return one.

// Reveal is deliberately NOT a manage/execute action: those are exposed to the
// agent as MCP tools, and a reveal is a human action. It also re-checks live
// authorization, because a cached owner claim is not proof the device still is one.

const headers = { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" };
const revealHeaders = { "Cache-Control": "private, no-store", "Pragma": "no-cache", "Referrer-Policy": "no-referrer" };

function failure(e: unknown) {
  const error = e instanceof IntegrationError ? e : new IntegrationError("integration_operation_failed", 400);
  return MsoResponse.json({ error: error.code }, { status: error.status, headers });
}

function revealFailure(e: unknown) {
  const error =
    e instanceof DemoCredentialError
      ? e
      : e instanceof IntegrationError
        ? new DemoCredentialError(e.code, e.status)
        : new DemoCredentialError("reveal_failed", 400);
  return MsoResponse.json({ error: error.code }, { status: error.status, headers: revealHeaders });
}

export async function handleGetIntegrations(req: MsoRequest): Promise<Response> {
  if ((await getSessionContext())?.role !== "owner")
    return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  try {
    return MsoResponse.json(await queryIntegrationAction(Object.fromEntries(req.msoUrl.searchParams)), { headers });
  } catch (e) {
    return failure(e);
  }
}

export async function handlePostIntegrations(req: MsoRequest): Promise<Response> {
  const ctx = await getSessionContext();
  if (ctx?.role !== "owner") return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  let mode = "";
  try {
    const body = await readSetupJson(req);
    mode = String(body.mode);
    const { mode: _, ...input } = body;
    if (mode === "reveal") {
      if (!ctx.session.device_id || !(await liveSessionAuthorized(ctx.session, "owner")))
        throw new DemoCredentialError("owner_required", 403);
      if (Object.keys(input).some((k) => !["provider", "user", "connection", "cwd", "demoId", "key"].includes(k)))
        throw new DemoCredentialError("invalid_reveal_fields");
      return MsoResponse.json(
        await revealSecret(input, { session: ctx.session, role: ctx.role, deviceId: ctx.session.device_id }),
        { headers: revealHeaders },
      );
    }
    if (!["manage", "execute"].includes(mode)) throw new IntegrationError("invalid_action_mode");
    const result = mode === "manage" ? await manageIntegrationAction(input) : await executeIntegrationAction(input);
    void audit({
      action: "infra.write",
      actor: ctx.session.device_id,
      target: String(input.user ?? "integrations"),
      ok: true,
      detail: `integrations.${mode}`,
    });
    return MsoResponse.json(result, { headers });
  } catch (e) {
    return mode === "reveal" ? revealFailure(e) : failure(e);
  }
}
