import { withIntegrationSelection, projectProviderQuery } from "@/lib/infra/connection-service";
import { selectionFrom } from "@/lib/infra/connection-dispatch";
import { projectKey } from "@/lib/infra/convex-project-link";
import { rateLimited } from "@/lib/host/limits-api";
import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { audit } from "@/lib/host/audit-api";
import { IntegrationError } from "@/lib/infra/identity";
import { pruneComposioSessions } from "@/lib/infra/composio-session-prune";
import { isInfraProviderId, listInfraProviders, removeInfraProvider, setInfraProvider, summarizeInfraProvider } from "@/lib/infra";

// Per-project view: cloud and self-hosted rows together, credentials never included.

const headers = { "Cache-Control": "no-store, private", "Pragma": "no-cache", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** A refused selection or removal is the caller's to fix; anything else stays a 500. */
function refusal(error: unknown): Response {
  if (!(error instanceof IntegrationError)) throw error;
  return MsoResponse.json({ error: error.code }, { status: error.status, headers });
}

async function ownerContext() {
  const context = await getSessionContext();
  return context?.role === "owner" ? context : null;
}

export async function handleGetInfraProviders(req: MsoRequest): Promise<Response> {
  const context = await ownerContext();
  if (!context) return MsoResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  if (rateLimited(`infra.providers:${context.session.device_id ?? "unknown"}`, 60, 60_000))
    return MsoResponse.json({ error: "rate_limited" }, { status: 429, headers });
  const params = Object.fromEntries(req.msoUrl.searchParams);
  const query = params.project;
  if (query !== undefined) {
    let project: string;
    try { project = projectKey(query); } catch { return MsoResponse.json({ error: "invalid_project_id" }, { status: 400, headers }); }
    const view = await withIntegrationSelection(selectionFrom(params), () => projectProviderQuery({ project, selector: selectionFrom(params) }));
    return MsoResponse.json(view, { headers });
  }
  try {
    const providers = await withIntegrationSelection(selectionFrom(params), () => listInfraProviders());
    return MsoResponse.json({ providers }, { headers });
  } catch (error) { return refusal(error); }
}

export async function handlePostInfraProviders(req: MsoRequest): Promise<Response> {
  const context = await ownerContext();
  if (!context) return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: { id?: string; user?: string; connection?: string; cwd?: string; values?: Record<string, unknown> };
  try { body = await req.json(); } catch { return MsoResponse.json({ error: "Invalid request body" }, { status: 400 }); }
  const id = String(body.id ?? "");
  if (!isInfraProviderId(id)) return MsoResponse.json({ error: "unknown infrastructure provider" }, { status: 404 });
  try {
    const values = await withIntegrationSelection(selectionFrom(body), () => setInfraProvider(id, body.values ?? {}));
    void audit({ action: "infra.write", actor: context.session.device_id, target: id, detail: "provider.configure" });
    return MsoResponse.json({ ok: true, provider: summarizeInfraProvider(id, values) });
  } catch (error) {
    void audit({ action: "infra.write", actor: context.session.device_id, target: id, ok: false, detail: `provider.configure: ${(error as Error).message}` });
    return MsoResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

export async function handleDeleteInfraProviders(req: MsoRequest): Promise<Response> {
  const context = await ownerContext();
  if (!context) return MsoResponse.json({ error: "Unauthorized" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!isInfraProviderId(id)) return MsoResponse.json({ error: "unknown infrastructure provider" }, { status: 404 });
  try {
    await withIntegrationSelection(selectionFrom(Object.fromEntries(req.msoUrl.searchParams)), () => removeInfraProvider(id));
    // The removal is already saved; an unreadable session cache must not report it as failed.
    if (id === "composio") await pruneComposioSessions().catch(() => undefined);
  } catch (error) {
    void audit({ action: "infra.write", actor: context.session.device_id, target: id, ok: false, detail: `provider.remove: ${(error as Error).message}` });
    return refusal(error);
  }
  void audit({ action: "infra.write", actor: context.session.device_id, target: id, detail: "provider.remove" });
  return MsoResponse.json({ ok: true });
}
