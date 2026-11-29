import { ApiError } from "../host-api.ts";
export { ApiError };
import { detectShellBridge } from "../shell-bridge.ts";
import type { ShellBridge } from "../shell-bridge.ts";
import { isRecord, requestJson } from "./settings-request.ts";
import { parseA2AState, parseInboundTokenRow } from "./settings-a2a-parse.ts";
import type {
  A2AActionBody,
  A2AInboundTokenCreated,
  A2ASettingsState,
} from "./settings-a2a-types.ts";

export * from "./settings-a2a-types.ts";
export { parseA2AState } from "./settings-a2a-parse.ts";

// ---------------------------------------------------------------------------
// Agent-to-Agent (A2A) registry, credentials, and inbound server
// ---------------------------------------------------------------------------

export async function readA2AState(
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<A2ASettingsState> {
  const raw = await requestJson("/api/v1/a2a?action=state", {
    label: "A2A settings",
    signal,
    fetcher,
    bridge,
  });
  return parseA2AState(raw);
}

/** Every mutation returns the raw payload: `register` returns `{ agent }`,
 *  `inbound-token-create` returns `{ token, profile }`, removals return `{ ok }`.
 *  Callers re-read state instead of merging, so a partial server write can never
 *  leave the panel asserting something the host did not accept. */
export async function postA2A(
  body: A2AActionBody,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<Record<string, unknown>> {
  const raw = await requestJson("/api/v1/a2a", {
    method: "POST",
    body: body as unknown as Record<string, unknown>,
    label: "A2A action",
    signal,
    fetcher,
    bridge,
  });
  if (!isRecord(raw)) throw new ApiError("The A2A action response is invalid.", 502);
  return raw;
}

export async function registerA2APeer(
  input: { url: string; alias?: string },
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<Record<string, unknown>> {
  const url = input.url.trim();
  if (!/^https?:\/\//i.test(url)) throw new ApiError("Enter an http:// or https:// agent card URL.", 400);
  const alias = input.alias?.trim();
  return postA2A({ action: "register", url, ...(alias ? { alias } : {}) }, signal, fetcher, bridge);
}

export async function removeA2APeer(
  target: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  const ref = target.trim();
  if (!ref) throw new ApiError("Select a peer agent to remove.", 400);
  await postA2A({ action: "remove", target: ref }, signal, fetcher, bridge);
}

export async function createA2AInboundToken(
  input: { label: string; scope: "read" | "write" | "exec" },
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<A2AInboundTokenCreated> {
  const label = input.label.trim();
  if (!label) throw new ApiError("Enter a label for the inbound credential.", 400);
  const raw = await postA2A({ action: "inbound-token-create", label, scope: input.scope }, signal, fetcher, bridge);
  const profile = parseInboundTokenRow(raw.profile);
  if (typeof raw.token !== "string" || !raw.token || !profile) {
    throw new ApiError("The A2A credential response is invalid.", 502);
  }
  return { token: raw.token, profile };
}

export async function removeA2AInboundToken(
  tokenId: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  const id = tokenId.trim();
  if (!id) throw new ApiError("Select an inbound credential to revoke.", 400);
  await postA2A({ action: "inbound-token-remove", tokenId: id }, signal, fetcher, bridge);
}

export function a2aTaskLabel(state: string): string {
  return state.replace(/^TASK_STATE_/, "").replaceAll("_", " ").toLowerCase();
}

export function shortA2AId(value: string): string {
  return value.length > 20 ? `${value.slice(0, 10)}\u2026${value.slice(-6)}` : value;
}
