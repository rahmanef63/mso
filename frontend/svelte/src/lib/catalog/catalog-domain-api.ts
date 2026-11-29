// Owner connect helpers beyond the registry write: local/SSH discovery, address
// probe, and custom domain binding.
// Routes verified before wiring:
//   GET  /api/v1/managed-apps/discover   app/api/v1/managed-apps/discover/route.ts
//   POST /api/v1/managed-apps/probe      app/api/v1/managed-apps/probe/route.ts
//   GET|POST /api/v1/shell-apps/[id]/domain  app/api/v1/shell-apps/[id]/domain/route.ts
// The domain route exports only GET and POST. There is no PATCH or DELETE, and
// `POST` is create-or-resume (`ensureShellAppDomain`), so the UI offers bind and
// re-check, never "unbind".
import { ApiError } from "../host-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { shellCall, mutationMessage } from "./catalog-shell-api.ts";
import {
  parseAppDomainRecord, parseConnectedAppManifest, parseDiscoverySnapshot, parseProbeResult,
  type AppDomainRecord, type AppDomainTarget, type ConnectedAppManifest, type DiscoverySnapshot,
  type DomainProviderId, type ProbeRequest, type ProbeResult,
} from "./catalog-shell-model.ts";

export {
  parseAppDomainRecord, parseConnectedAppManifest, parseDiscoverySnapshot, parseProbeResult,
  mutationMessage, ApiError,
};
export type {
  AppDomainRecord, AppDomainTarget, ConnectedAppManifest, DiscoverySnapshot,
  DomainProviderId, ProbeRequest, ProbeResult,
};

const DOMAIN_ERRORS: Record<string, string> = {
  invalid_hostname: "That hostname cannot be published. Use a separate host name and zone.",
  invalid_target: "Enter a public IPv4 address or a DNS name for this record.",
  unsupported_provider: "The selected provider cannot create that record type.",
  domain_conflict: "That hostname is already bound to another app.",
  app_not_found: "That app is no longer registered. Refresh and retry.",
  provider_unavailable: "The DNS provider is unavailable. Retry when ready.",
};

export function domainMessage(status: number, code?: string): string {
  if (code && DOMAIN_ERRORS[code]) return DOMAIN_ERRORS[code];
  return mutationMessage(status, code);
}

export type DomainBindingRequest = {
  provider: DomainProviderId; hostname: string; target: AppDomainTarget; zoneName?: string;
};

/** Publishes (or resumes) one hostname for one shell app. Order is the server's:
 *  loopback probe, then DNS, then route, then verify, so this read is never fast. */
export async function bindShellAppDomain(
  appId: string, input: DomainBindingRequest, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<AppDomainRecord> {
  let data: unknown;
  try {
    data = await shellCall({
      path: `/api/v1/shell-apps/${encodeURIComponent(appId)}/domain`,
      payload: {
        provider: input.provider, hostname: input.hostname.trim(), target: input.target,
        ...(input.zoneName?.trim() ? { zoneName: input.zoneName.trim() } : {}),
      },
      timeout: 90_000,
    }, signal, fetcher, bridge);
  } catch (error) {
    throw error instanceof ApiError ? error : new ApiError(domainMessage(502), 502);
  }
  const record = parseAppDomainRecord(data);
  if (!record) throw new ApiError("The MSO domain response is invalid.", 502);
  return record;
}

/** `null` means no hostname is bound yet, which is a normal answer, not an error. */
export async function readShellAppDomain(
  appId: string, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<AppDomainRecord | null> {
  const data = await shellCall({
    path: `/api/v1/shell-apps/${encodeURIComponent(appId)}/domain`, timeout: 30_000,
  }, signal, fetcher, bridge);
  if (data === null) return null;
  const record = parseAppDomainRecord(data);
  if (!record) throw new ApiError("The MSO domain response is invalid.", 502);
  return record;
}

export async function discoverLocalHosts(
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<DiscoverySnapshot> {
  const data = await shellCall({ path: "/api/v1/managed-apps/discover", timeout: 30_000 }, signal, fetcher, bridge);
  const snapshot = parseDiscoverySnapshot(data);
  if (!snapshot) throw new ApiError("The MSO discovery response is invalid.", 502);
  return snapshot;
}

export async function probeAppAddress(
  request: ProbeRequest, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<ProbeResult> {
  const data = await shellCall({
    path: "/api/v1/managed-apps/probe", timeout: 45_000,
    payload: request as unknown as Record<string, unknown>,
  }, signal, fetcher, bridge);
  const probe = parseProbeResult(data);
  if (!probe) throw new ApiError("The MSO probe response is invalid.", 502);
  return probe;
}

/** The probe route drops anything without an exact mode+address pair into
 *  `invalid_probe_request`, so the form derives the mode from the address. */
export function probeRequestForAddress(raw: string): ProbeRequest | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { return null; }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.protocol === "https:") return { mode: "https-url", url: trimmed };
  if (parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)) {
    return { mode: "local-existing", endpoint: trimmed };
  }
  return null;
}

const port = (raw: string | undefined, fallback?: number): number | null => {
  if (!raw?.trim()) return fallback ?? null;
  const value = Number(raw.trim());
  return Number.isInteger(value) && value >= 1 && value <= 65_535 ? value : null;
};

export function sshTunnelRequest(input: {
  sshUser: string; sshHost: string; sshPort?: string; remotePort: string;
  localPort?: string; identityFile?: string; testSsh?: boolean;
}): ProbeRequest | null {
  const sshPort = port(input.sshPort, 22), remotePort = port(input.remotePort);
  const localPort = input.localPort?.trim() ? port(input.localPort) : undefined;
  if (!input.sshUser.trim() || !input.sshHost.trim() || sshPort === null || remotePort === null || localPort === null) return null;
  return {
    mode: "ssh-tunnel", sshUser: input.sshUser.trim(), sshHost: input.sshHost.trim(), sshPort, remotePort,
    ...(localPort ? { localPort } : {}),
    ...(input.identityFile?.trim() ? { identityFile: input.identityFile.trim() } : {}),
    testSsh: input.testSsh === true,
  };
}
