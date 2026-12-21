import { ApiError, isNonEmpty, isRecord, requestJson } from "./integrations-workspace-api.ts";
import { manageErrorMessage } from "./integrations-manage-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";

/**
 * Demo logins: throwaway sign-ins an agent may use to test a site in one project folder.
 * They are `demo.*` manage actions, scoped by the folder's credential-owner binding.
 * A list never carries a password; one password is read only by a human `mode: "reveal"`.
 *
 * Replaces the demo screen of the compressed lib/infra/connection-ui.ts.
 */
export type DemoLogin = { id: string; email: string; label: string | null; site: string | null; notes: string | null };

export type NewDemoLogin = { email: string; password: string; label?: string; site?: string; notes?: string };

const DEMO_ERRORS: Record<string, string> = {
  demo_route_changed: "The folder route changed. Reload connections and choose the project again.",
  demo_credential_exists: "This folder already has a demo login with that email.",
  demo_credential_not_found: "That demo login no longer exists. Refresh the list.",
  demo_store_capacity: "The demo login store is full. Delete logins you no longer need.",
  invalid_demo_email: "Enter a valid email address.",
  invalid_demo_password: "Enter a password of 1 to 4096 characters on one line.",
  invalid_demo_label: "Keep the label to 120 characters without control characters.",
  invalid_demo_site: "Keep the site to 2048 characters without control characters.",
  invalid_demo_notes: "Keep the notes to 2000 characters without control characters.",
  workspace_cwd_required: "Choose a project folder first.",
  workspace_folder_not_bound: "That folder is not routed to a credential owner. Route it under Owner and routing.",
  unsafe_demo_directory: "The demo login store on the host is not safe to use. Check its permissions.",
  unsafe_demo_store: "The demo login store on the host is not safe to use. Check its permissions.",
  invalid_or_unsafe_demo_store: "The demo login store on the host could not be read safely.",
  invalid_demo_store: "The demo login store on the host is damaged.",
  secret_field_not_revealable: "This password is not available. Refresh the list.",
  rate_limited: "Too many reveals. Wait a minute and retry.",
  owner_required: "Owner access is required. Sign in again from an Owner device.",
};

function failure(label: string) {
  return (status: number, body: unknown) => {
    const code = isRecord(body) ? body.error : undefined;
    const known = typeof code === "string" && Object.hasOwn(DEMO_ERRORS, code) ? DEMO_ERRORS[code] : null;
    return new ApiError(known ?? manageErrorMessage(code, `${label} failed (${status}).`), status);
  };
}

function requireFolder(cwd: string): string {
  if (!cwd.startsWith("/") || cwd.length > 4096 || /[\x00-\x1f\x7f]/.test(cwd)) throw new ApiError(DEMO_ERRORS.workspace_cwd_required, 400);
  return cwd;
}

const optional = (v: unknown): string | null => (isNonEmpty(v) ? v : null);

function readLogin(raw: unknown): DemoLogin | null {
  if (!isRecord(raw) || !isNonEmpty(raw.id) || !isNonEmpty(raw.email)) return null;
  // Only the fields the screen shows are kept; a password in the response is never read.
  return { id: raw.id, email: raw.email, label: optional(raw.label), site: optional(raw.site), notes: optional(raw.notes) };
}

async function manage(
  body: Record<string, unknown>, label: string, signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge,
): Promise<unknown> {
  return requestJson("/api/v1/integrations", { method: "POST", label, redirect: "error", body: { mode: "manage", ...body }, responseError: failure(label) },
    signal, fetcher, bridge);
}

export async function listDemoLogins(
  cwd: string, owner: string, signal = new AbortController().signal, fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<DemoLogin[]> {
  const result = await manage({ action: "demo.list", cwd: requireFolder(cwd) }, "Demo logins", signal, fetcher, bridge);
  if (!isRecord(result) || !Array.isArray(result.demoUsers)) throw new ApiError("The demo login list is invalid.", 502);
  if (result.owner !== owner || result.workspace !== cwd) {
    throw new ApiError("The folder route changed. Reload connections and select the project again.", 409);
  }
  return result.demoUsers.map(readLogin).filter((row): row is DemoLogin => row !== null);
}

export async function createDemoLogin(
  cwd: string, expectedOwner: string, input: NewDemoLogin, signal = new AbortController().signal,
  fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  if (!isNonEmpty(expectedOwner)) throw new ApiError(DEMO_ERRORS.demo_route_changed, 409);
  const email = input.email.trim();
  if (!/^[^@\s]+@[^@.\s]+(\.[^@.\s]+)+$/.test(email)) throw new ApiError(DEMO_ERRORS.invalid_demo_email, 400);
  if (!input.password || /[\0\n\r]/.test(input.password)) throw new ApiError(DEMO_ERRORS.invalid_demo_password, 400);
  const extra: Record<string, string> = {};
  for (const key of ["label", "site", "notes"] as const) {
    const value = input[key]?.trim();
    if (value) extra[key] = value;
  }
  await manage({ action: "demo.create", confirm: true, expectedOwner, cwd: requireFolder(cwd), email, password: input.password, ...extra },
    "Demo login", signal, fetcher, bridge);
}

export async function deleteDemoLogin(
  cwd: string, id: string, signal = new AbortController().signal,
  fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  await manage({ action: "demo.delete", confirm: true, cwd: requireFolder(cwd), id }, "Demo login delete", signal, fetcher, bridge);
}

/** The one request that returns a demo password. Human action only; the server audits it. */
export async function revealDemoPassword(
  cwd: string, id: string, signal: AbortSignal, fetcher: typeof fetch = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<string> {
  const result = await requestJson("/api/v1/integrations", {
    method: "POST", label: "Demo password", redirect: "error",
    body: { mode: "reveal", cwd: requireFolder(cwd), demoId: id, key: "password" }, responseError: failure("Demo password"),
  }, signal, fetcher, bridge);
  signal.throwIfAborted();
  if (!isRecord(result) || result.key !== "password" || !isNonEmpty(result.value)) {
    throw new ApiError("Could not read this password. Refresh the list and retry.", 502);
  }
  return result.value;
}
