import { audit } from "@/lib/host/audit";
import { safeProviderFetch } from "@/lib/host/ssrf";
import { httpActionBody, httpActionUrl } from "./http-action-definition";
import { resolveHttpAction } from "./http-action-store";

export const HTTP_ACTION_TIMEOUT_MS = 10_000;
export const HTTP_ACTION_MAX_RESPONSE = 64 * 1024;
const CORRELATION_HEADERS = ["x-request-id", "x-correlation-id", "request-id"];
const NODE_KEYS = ["action", "payload", "onError", "retry"];

export type HttpActionReceipt = { action: string; revision: string; ok: true; status: number; correlationId?: string };
type Outcome = "ok" | "http_status" | "redirect_refused" | "response_too_large" | "timeout" | "network_error" | "destination_refused";

/** Only an ID-shaped value is passed on, and never one that echoes the secret. */
function correlationId(headers: Headers, secret: string): string | undefined {
  const value = CORRELATION_HEADERS.map((name) => headers.get(name)).find(Boolean);
  if (!value || !/^[A-Za-z0-9._:-]{1,128}$/.test(value) || value.includes(secret) || secret.includes(value)) return undefined;
  return value;
}

/** The body is counted and dropped. A run never sees it. */
async function withinLimit(response: Response): Promise<boolean> {
  if (!response.body) return true;
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > HTTP_ACTION_MAX_RESPONSE) return false;
  }
  return true;
}

async function send(url: URL, init: RequestInit, secret: string): Promise<{ outcome: Outcome; sent: boolean; status?: number; correlationId?: string }> {
  const signal = AbortSignal.timeout(HTTP_ACTION_TIMEOUT_MS);
  let sent = false, status: number | undefined;
  try {
    const response = await safeProviderFetch(url, { ...init, signal }, () => { sent = true; });
    status = response.status;
    const id = correlationId(response.headers, secret), facts = { sent: true, status, ...(id ? { correlationId: id } : {}) };
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { outcome: status >= 300 && status < 400 ? "redirect_refused" : "http_status", ...facts };
    }
    return { outcome: await withinLimit(response) ? "ok" : "response_too_large", ...facts };
  } catch (error) {
    const refused = ["MSO_FORBIDDEN_PROVIDER_ENDPOINT", "MSO_DEPLOYMENT_PRIVATE_ROUTE"].includes(String((error as { code?: unknown }).code));
    // The upstream message is dropped on purpose: it can quote what was sent.
    return { outcome: refused ? "destination_refused" : signal.aborted ? "timeout" : "network_error", sent, ...(status ? { status } : {}) };
  }
}

export async function runHttpAction(principal: string, config: Record<string, unknown>): Promise<HttpActionReceipt> {
  const extra = Object.keys(config).find((key) => !NODE_KEYS.includes(key));
  if (extra !== undefined) throw new Error("http_action node accepts only action and payload; the destination is fixed by its owner");
  if (typeof config.action !== "string" || !config.action) throw new Error("http_action node requires action");
  const { definition, revision, secret } = await resolveHttpAction(principal, config.action);
  const body = httpActionBody(definition, config.payload ?? {});
  const headers = { "content-type": "application/json", accept: "application/json", [definition.header]: definition.scheme === "none" ? secret : `${definition.scheme} ${secret}` };
  const result = await send(httpActionUrl(definition), { method: definition.method, headers, body }, secret);
  const ok = result.outcome === "ok";
  await audit({
    action: "workflow.http_action", actor: principal, target: definition.id, ok, detail: result.outcome,
    meta: { origin: definition.origin, method: definition.method, revision: revision.slice(0, 12), sent: result.sent, ...(result.status ? { status: result.status } : {}), ...(result.correlationId ? { correlationId: result.correlationId } : {}) },
  });
  if (!ok) {
    const facts = [result.outcome, result.status ? `status ${result.status}` : "", result.correlationId ? `reference ${result.correlationId}` : ""].filter(Boolean).join(", ");
    throw new Error(`http action ${definition.id} failed: ${facts}. ${result.sent ? "The request was sent, so check the service before running it again." : "Nothing was sent."}`);
  }
  return { action: definition.id, revision, ok: true, status: result.status!, ...(result.correlationId ? { correlationId: result.correlationId } : {}) };
}
