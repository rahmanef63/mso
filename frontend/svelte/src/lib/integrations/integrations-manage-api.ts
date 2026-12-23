import { ApiError, requestJson } from "./integrations-workspace-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";

/**
 * Changes to one named connection, sent as `mode: "manage"` to `/api/v1/integrations`.
 * The server checks every field against `lib/infra/connection-manage.ts`; these helpers
 * send exactly the fields each action accepts and nothing else.
 */
export type ConnectionRef = { user: string; provider: string; connection: string };

export type CopyConnectionInput = {
  target: string; targetConnection: string; label: string; copyCredentials: boolean; makeDefault: boolean;
};

export type ShareConnectionInput = { target: string; label: string; makeDefault: boolean };

const IDENTITY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Plain-language messages for the server's error codes. Unknown codes keep the status message. */
const ERROR_MESSAGES: Record<string, string> = {
  connection_exists: "That owner already has a connection with this id. Choose another id.",
  connection_has_folder_binding: "A folder is routed to this connection. Remove that folder binding first.",
  connection_has_shared_dependents: "Other owners use this connection through a shared alias. Unshare those first.",
  connection_alias_limit: "This connection already has the most shared aliases it can have.",
  connection_changed: "This connection changed while the request was running. Refresh and try again.",
  connection_not_shared: "This connection is not a shared alias.",
  external_connections_cannot_share: "Only connections that store their credential in MSO can be shared.",
  google_app_has_connections: "Google connections still use this OAuth app. Delete or move them first.",
  mcp_shared_authorization_not_supported: "A signed-in MCP connection cannot be shared. The other owner has to sign in too.",
  google_shared_authorization_not_supported: "Google connections cannot be shared.",
  invalid_label: "Enter a label of 1 to 120 characters without control characters.",
  shared_alias_cannot_share: "A shared alias cannot be shared again. Share the original connection.",
  shared_alias_copy_from_owner: "Copy the original connection from its owner, not the shared alias.",
  shared_alias_readonly: "A shared alias is read-only. Change the original connection instead.",
  shared_alias_same_user: "Choose another owner. A connection cannot be shared with its own owner.",
  shared_alias_use_unshare: "Use Unshare to remove a shared alias.",
  shared_backing_not_found: "The original connection behind this alias no longer exists.",
  unknown_credential_field: "This provider has no credential field with that key.",
  user_not_found: "That credential owner no longer exists. Refresh the page.",
  broker_has_linked_connections: "Connections still authorize through this one. Remove them first.",
  user_exists: "An owner with that id already exists. Choose another id.",
  user_has_shared_dependents: "Other owners use connections shared by this owner. Unshare those first.",
  connection_busy: "A connection of this owner is in use right now. Try again in a moment.",
  connection_not_found: "That connection no longer exists. Refresh the page.",
  integration_has_variables: "An integration variable points at this owner or connection. Remove that variable first.",
  invalid_folder: "Enter an absolute folder path, such as /home/user/project.",
  invalid_variable_key: "Use capital letters, digits and underscores, starting with a letter (for example DEPLOY_TOKEN).",
  invalid_variable_reference: "That variable must point at an existing connection.",
};

export function manageErrorMessage(code: unknown, fallback: string): string {
  return typeof code === "string" && Object.hasOwn(ERROR_MESSAGES, code) ? ERROR_MESSAGES[code] : fallback;
}

function requireIdentity(value: string, field: string): string {
  const clean = value.trim();
  if (!IDENTITY.test(clean)) throw new ApiError(`Invalid ${field}. Use letters, digits, dot, dash or underscore.`, 400);
  return clean;
}

function requireLabel(value: string): string {
  const clean = value.trim();
  if (!clean || clean.length > 120 || /[\x00-\x1f\x7f]/.test(clean)) {
    throw new ApiError(ERROR_MESSAGES.invalid_label, 400);
  }
  return clean;
}

async function manage(
  action: string, fields: Record<string, string | boolean>, label: string,
  signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge,
): Promise<void> {
  await requestJson("/api/v1/integrations", {
    method: "POST", label,
    body: { mode: "manage", action, confirm: true, ...fields },
    responseError: (status, body) => {
      const code = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
      return new ApiError(manageErrorMessage(code, `${label} failed (${status}).`), status);
    },
  }, signal, fetcher, bridge);
}

const refFields = (ref: ConnectionRef) => ({ user: ref.user, provider: ref.provider, connection: ref.connection });

export async function setDefaultConnection(ref: ConnectionRef, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge()) {
  await manage("connection.default", refFields(ref), "Make default", signal, fetcher, bridge);
}

export async function renameConnection(
  ref: ConnectionRef, label: string, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  await manage("connection.rename", { ...refFields(ref), label: requireLabel(label) }, "Rename", signal, fetcher, bridge);
}

export async function deleteConnection(ref: ConnectionRef, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge()) {
  await manage("connection.delete", refFields(ref), "Delete connection", signal, fetcher, bridge);
}

/** Removes every stored credential field, or one field when `key` is given. */
export async function clearConnectionCredentials(
  ref: ConnectionRef, key: string | null, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  const fields = key === null ? refFields(ref) : { ...refFields(ref), key };
  await manage("credential.delete", fields, "Clear credentials", signal, fetcher, bridge);
}

export async function copyConnection(
  ref: ConnectionRef, input: CopyConnectionInput, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  const target = requireIdentity(input.target, "target owner");
  if (target === ref.user) throw new ApiError("Choose another owner to copy the connection to.", 400);
  await manage("connection.duplicate", {
    ...refFields(ref), target,
    targetConnection: requireIdentity(input.targetConnection, "connection id"),
    label: requireLabel(input.label), copyCredentials: input.copyCredentials, makeDefault: input.makeDefault,
  }, "Copy connection", signal, fetcher, bridge);
}

export async function shareConnection(
  ref: ConnectionRef, input: ShareConnectionInput, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  const target = requireIdentity(input.target, "target owner");
  if (target === ref.user) throw new ApiError(ERROR_MESSAGES.shared_alias_same_user, 400);
  await manage("connection.share", {
    ...refFields(ref), target, label: requireLabel(input.label), makeDefault: input.makeDefault,
  }, "Share connection", signal, fetcher, bridge);
}

export async function unshareConnection(ref: ConnectionRef, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge()) {
  await manage("connection.unshare", refFields(ref), "Unshare", signal, fetcher, bridge);
}

// Credential owners -------------------------------------------------------------

export async function renameOwner(
  user: string, target: string, label: string, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  const next = requireIdentity(target, "owner id");
  await manage("user.rename", { user, target: next, label: requireLabel(label) }, "Rename owner", signal, fetcher, bridge);
}

export async function duplicateOwner(
  user: string, target: string, label: string, copyCredentials: boolean,
  signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  const next = requireIdentity(target, "owner id");
  if (next === user) throw new ApiError(ERROR_MESSAGES.user_exists, 400);
  await manage("user.duplicate", { user, target: next, label: requireLabel(label), copyCredentials },
    "Duplicate owner", signal, fetcher, bridge);
}

export async function setDefaultOwner(user: string, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge()) {
  await manage("user.default", { user }, "Set default owner", signal, fetcher, bridge);
}

export async function deleteOwner(user: string, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge()) {
  await manage("user.delete", { user }, "Delete owner", signal, fetcher, bridge);
}

// Folder routing ----------------------------------------------------------------

function requireFolder(path: string): string {
  const clean = path.trim();
  if (!clean.startsWith("/") || clean.length > 4096 || /[\x00-\x1f]/.test(clean)) {
    throw new ApiError(ERROR_MESSAGES.invalid_folder, 400);
  }
  return clean;
}

/** Routes a folder to an owner. With `pin`, the folder also uses that named connection for its provider. */
export async function mapFolder(
  user: string, path: string, pin: { provider: string; connection: string } | null,
  signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  const fields: Record<string, string> = { user, path: requireFolder(path) };
  if (pin) Object.assign(fields, { provider: pin.provider, connection: pin.connection });
  await manage("folder.map", fields, "Route folder", signal, fetcher, bridge);
}

export async function unmapFolder(path: string, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge()) {
  await manage("folder.unmap", { path }, "Remove folder route", signal, fetcher, bridge);
}

// Integration variables ---------------------------------------------------------

const VARIABLE_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;

export async function setVariable(
  key: string, ref: ConnectionRef, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge(),
) {
  const clean = key.trim();
  if (!VARIABLE_KEY.test(clean)) throw new ApiError(ERROR_MESSAGES.invalid_variable_key, 400);
  await manage("variable.set", { key: clean, ...refFields(ref) }, "Save variable", signal, fetcher, bridge);
}

export async function deleteVariable(key: string, signal: AbortSignal, fetcher = fetch, bridge = detectShellBridge()) {
  await manage("variable.delete", { key }, "Remove variable", signal, fetcher, bridge);
}
