// Web-standard OAuth consent route handler (GET renders consent HTML, POST approves).
// Replaces the legacy Next.js Server Component + React ConsentForm with zero React/Next UI dependency.

import { MsoResponse } from "@/lib/http/mso-fetch";
import { requireSession } from "@/lib/auth/require-session";
import { getClient, isAutoRegisterableClientId } from "@/lib/mcp/store";
import { isAllowedRedirect } from "@/lib/mcp/pkce";
import { denyUrl, selfUrl } from "@/lib/mcp/redirect";
import { defaultConsentScope, maxScope, mcpEnabled, type Scope } from "@/lib/mcp/scope";
import { readRequestText, RequestBodyError } from "@/lib/security/request-body";
import { approve } from "./actions";
import { consentStyle } from "./consent-style";
import { sessionConsentOffer } from "./session-consent";
import { esc, hiddenInputs, sessionView } from "./session-view";

const MAX_CONSENT_BODY_BYTES = 16 * 1024;

const TIERS: { value: Scope; label: string; blurb: string }[] = [
  { value: "read", label: "Read only", blurb: "List and read files, disk usage, CPU/memory, processes, installed apps." },
  { value: "write", label: "Read + change settings and files", blurb: "Create, overwrite, move, copy and delete files; change workflows, agent identities, integrations and DNS." },
  { value: "exec", label: "Full shell", blurb: "Everything above, plus run any shell command as you, and power the browser session." },
];

function htmlPage(title: string, body: string, status = 200, callback?: string): MsoResponse {
  // Chromium can block a cross-origin redirect chained from a form with
  // form-action 'self'. A fresh document ends that chain without relaxing CSP.
  // The URL comes only from approve(), which validates the callback and issuer.
  const handoff = callback ? `<meta http-equiv="refresh" content="1; url=${esc(callback)}">` : "";
  const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${handoff}<style>${consentStyle}</style></head><body><main id="main-content" class="card">${body}</main></body></html>`;
  return new MsoResponse(doc, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

function resolveIssuer(h: Headers): string {
  const configured = process.env.OS_PUBLIC_ORIGIN?.trim();
  const forwardedHost = h.get("x-forwarded-host")?.split(",")[0].trim();
  const host = forwardedHost || h.get("host")?.trim() || "";
  const isLoopback = host.startsWith("localhost") || host.startsWith("127.") || host.startsWith("[::1]");
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() || (isLoopback ? "http" : "https");
  try {
    return configured ? new URL(configured).origin : new URL(`${proto}://${host}`).origin;
  } catch {
    return "";
  }
}

export async function GET(req: Request): Promise<MsoResponse> {
  if (!mcpEnabled()) return htmlPage("Not Found", "<h1>Not Found</h1>", 404);
  const url = new URL(req.url);
  const q: Record<string, string> = {};
  url.searchParams.forEach((v, k) => { if (!(k in q)) q[k] = v; });
  const one = (k: string) => q[k] ?? "";

  const clientId = one("client_id");
  const issuer = resolveIssuer(req.headers);
  const expectedResource = issuer ? `${issuer}/mcp` : "";
  const resource = one("resource") || expectedResource;
  const offlineAccess = one("scope").split(/\s+/).includes("offline_access");
  const redirectUri = one("redirect_uri");
  const challenge = one("code_challenge");
  const method = one("code_challenge_method");

  if (!(await requireSession())) {
    const here = selfUrl(q);
    return htmlPage(
      "Unlock mso to continue",
      `<h1>Unlock mso to continue</h1><p>This page needs your signed-in session. Unlock mso in a new tab, then come back here and press Continue. <strong>Do not close this tab.</strong></p><div class="actions"><a class="btn btn-secondary" href="/" target="_blank" rel="noopener noreferrer">Unlock mso in a new tab</a><a class="btn" href="${esc(here)}">Continue</a></div>`,
    );
  }

  const registered = await getClient(clientId);
  const autoRegisterable = !registered && isAutoRegisterableClientId(clientId);
  const allowedRedirects = registered ? registered.redirectUris : autoRegisterable ? [redirectUri] : null;
  const problem =
    !clientId ? "The client did not send a client_id."
    : !allowedRedirects ? "This client must register before requesting authorization."
    : !allowedRedirects.includes(redirectUri) ? "That redirect target is not registered for this client."
    : !isAllowedRedirect(redirectUri) ? "The client's redirect target is missing, or is not https (or localhost)."
    : method !== "S256" || !challenge ? "The client did not use PKCE with S256, which mso requires."
    : !issuer || resource !== expectedResource ? "The OAuth resource does not match this MSO MCP endpoint."
    : null;

  if (problem) {
    return htmlPage("Cannot connect this client", `<h1>Cannot connect this client</h1><p>${esc(problem)}</p>`, 400);
  }

  const ceiling = maxScope();
  const allowed = TIERS.slice(0, TIERS.findIndex((t) => t.value === ceiling) + 1);
  const preselected = defaultConsentScope(ceiling);
  const deny = denyUrl(redirectUri, one("state"), issuer);
  const redirectOrigin = new URL(redirectUri).origin;
  const displayName = registered?.name?.trim() || "unverified client";
  const trustLabel = registered
    ? "Dynamically registered client (unverified)"
    : "Unverified client (not pre-registered)";
  const clientIdLabel = registered ? "Client ID" : "Self-declared client ID";
  const hidden: Record<string, string> = {
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: method,
    state: one("state"),
    resource,
    issuer,
    offline_access: offlineAccess ? "1" : "0",
  };
  const offer = registered ? await sessionConsentOffer({ ...hidden, offline_access: "0" }, registered) : null;
  const tierInputs = allowed
    .map(
      (t) =>
        `<label class="tier"><input type="radio" name="scope" value="${esc(t.value)}"${t.value === preselected ? " checked" : ""}><span><strong>${esc(t.label)}</strong><br><small>${esc(t.blurb)}</small></span></label>`,
    )
    .join("");
  const cancelBtn = deny ? `<a class="btn btn-secondary" href="${esc(deny)}">Cancel</a>` : "";

  return htmlPage(
    `Connect ${displayName}`,
    `<h1>Connect ${esc(displayName)} to your VPS</h1>
     <div class="badge">${esc(trustLabel)}</div>
     <div class="meta">${esc(clientIdLabel)}: <code>${esc(clientId)}</code></div>
     <div class="meta">Sends authorization to host</div><div class="host">${esc(redirectOrigin)}</div>
     <div class="meta">Callback path: <code>${esc(new URL(redirectUri).pathname)}</code></div>
     ${offer ? sessionView(offer, hidden) : ""}
     <form method="POST" action="/oauth/authorize">${hiddenInputs(hidden)}
       <fieldset><legend>${offer ? "Standard access" : "What it may do"}</legend>
       <p>${offlineAccess ? "Includes offline access. " : ""}Revoke access in Settings → MCP.</p>
       ${tierInputs}</fieldset>
       <div class="actions"><button type="submit">Allow</button>${cancelBtn}</div>
     </form>`,
  );
}

async function parseConsentForm(req: Request): Promise<FormData> {
  const rawContentType = req.headers.get("content-type") ?? "";
  const mediaType = rawContentType.split(";")[0].trim().toLowerCase();
  if (mediaType && mediaType !== "application/x-www-form-urlencoded" && mediaType !== "multipart/form-data") {
    throw new RequestBodyError(415, "unsupported_media_type");
  }
  const raw = await readRequestText(req, MAX_CONSENT_BODY_BYTES);
  if (mediaType === "multipart/form-data") {
    return new Response(raw, { headers: { "content-type": rawContentType } }).formData();
  }
  const form = new FormData();
  for (const [key, value] of new URLSearchParams(raw)) form.append(key, value);
  return form;
}

export async function POST(req: Request): Promise<MsoResponse> {
  if (!mcpEnabled()) return htmlPage("Not Found", "<h1>Not Found</h1>", 404);
  let form: FormData;
  try {
    form = await parseConsentForm(req);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      const msg = error.status === 413 ? "Authorization request body is too large."
        : error.status === 408 ? "Authorization request timed out."
        : error.status === 415 ? "Unsupported form encoding."
        : "Invalid authorization form body.";
      return htmlPage("Authorization refused", `<h1>Authorization refused</h1><p role="alert">${esc(msg)}</p>`, error.status);
    }
    return htmlPage("Authorization refused", '<h1>Authorization refused</h1><p role="alert">Invalid authorization form body.</p>', 400);
  }
  const result = await approve(form);
  if (!result.ok) {
    return htmlPage("Authorization refused", `<h1>Authorization refused</h1><p role="alert">${esc(result.error)}</p>`, 400);
  }
  if ("revoked" in result) {
    return htmlPage("Session revoked", '<h1 lang="id">Izin sesi dicabut</h1><p lang="id">Tutup halaman ini dan hubungkan ulang jika perlu.</p>');
  }
  const title = result.denied ? "Authorization denied" : "Authorization approved";
  return htmlPage(
    title,
    `<h1>${title}</h1><p>Returning to the app that requested access. If it does not open automatically, select Continue.</p><div class="actions"><a class="btn" href="${esc(result.redirectTo)}" rel="noreferrer">Continue</a></div>`,
    200,
    result.redirectTo,
  );
}
