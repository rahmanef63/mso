// Pure, DOM-free shapes shared by the App Store connect/import/domain panels.
// The server owns these contracts (`lib/contracts/app-domain.ts`,
// `lib/contracts/connected-app-manifest.ts`, `lib/contracts/app-discovery.ts`,
// `lib/contracts/remote-connect.ts`); this file mirrors them for the browser and
// the parity test in `tests/catalog-shell.test.ts` fails when they drift.

export type DomainProviderId = "cloudflare" | "hostinger" | "dokploy" | "custom";
export const DOMAIN_PROVIDER_IDS: readonly DomainProviderId[] = ["cloudflare", "hostinger", "dokploy", "custom"];
export type AppDomainPhase = "pending" | "dns-ready" | "route-ready" | "ready" | "blocked";
export type AppDomainTarget = { kind: "ipv4"; value: string } | { kind: "cname"; value: string };
export type AppDomainRecord = {
  appId: string; hostname: string; phase: AppDomainPhase; provider: DomainProviderId | null;
  dnsAction?: "created" | "updated" | "unchanged"; routeAction?: "created" | "unchanged";
  error?: string; localOrigin?: string; verifiedAt?: number; updatedAt: number;
};

export type ConnectedAppManifest = {
  schema: "urn:mso:connected-app:v1"; schemaVersion: 1; id: string; version: string;
  title: string; description: string; publisher: string; presentation: "embed" | "tab";
};
export const MANIFEST_MAX_BYTES = 8192;

export type DiscoveredApp = {
  id: string; name: string; description: string; ownership: string; running: boolean;
  source: string; recommendedAction: string; hint: string;
  detectedEndpoint?: string; detectedPath?: string; containerName?: string; managedAppId?: string;
};
export type DiscoverySnapshot = { checkedAt: string; dockerAvailable: boolean; apps: DiscoveredApp[] };

export type ProbeMode = "https-url" | "local-existing" | "ssh-tunnel";
export type ProbeRequest =
  | { mode: "https-url"; url: string }
  | { mode: "local-existing"; endpoint: string; dataDir?: string }
  | { mode: "ssh-tunnel"; sshUser: string; sshHost: string; sshPort: number; remotePort: number; localPort?: number; identityFile?: string; testSsh: boolean };
export type ProbeCheck = { label: string; status: "ok" | "warn" | "error"; detail: string };
export type ProbeResult = {
  ok: boolean; mode: ProbeMode; summary: string; checks: ProbeCheck[];
  recommendation?: { embedMode?: "iframe" | "remote"; suggestedUrl?: string; tunnelCommand?: string };
};

const PROVIDER_LABEL: Record<DomainProviderId, string> = {
  cloudflare: "Cloudflare", hostinger: "Hostinger", dokploy: "Dokploy", custom: "Custom (you manage DNS)",
};
export const providerLabel = (id: DomainProviderId): string => PROVIDER_LABEL[id];

/** Mirrors `domainProviderCapabilities` on the server. `custom` never writes DNS;
 *  it is still selectable because the operator writes the record by hand. */
const CAPABILITIES: Record<DomainProviderId, { aRecord: boolean; cname: boolean }> = {
  cloudflare: { aRecord: true, cname: true },
  hostinger: { aRecord: true, cname: true },
  dokploy: { aRecord: false, cname: false },
  custom: { aRecord: false, cname: false },
};

export function providerBlockReason(id: DomainProviderId, recordType: "A" | "CNAME"): string | null {
  if (id === "custom") return null;
  const capability = CAPABILITIES[id];
  if (recordType === "A" ? capability.aRecord : capability.cname) return null;
  return id === "dokploy"
    ? "Dokploy owns the ingress, not the DNS zone, so it cannot create this record."
    : `${providerLabel(id)} cannot create ${recordType} records.`;
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
export const isHostname = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 253 && HOSTNAME.test(value);

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
function ipv4(value: string): string | null {
  const match = IPV4.exec(value);
  if (!match) return null;
  return match.slice(1).every((part) => Number(part) <= 255) ? value : null;
}

/** Public target for a DNS record: an IPv4 address or a DNS name. */
export function targetFor(value: string): AppDomainTarget | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const address = ipv4(trimmed);
  if (address) return { kind: "ipv4", value: address };
  return isHostname(trimmed) ? { kind: "cname", value: trimmed.toLowerCase() } : null;
}

/** Default hostname offered in the step: the app host when it is a real name. */
export function hostnameFromUrl(url: string | null | undefined): string {
  if (!url) return "";
  try {
    const hostname = new URL(url).hostname;
    return targetFor(hostname)?.kind === "cname" ? hostname : "";
  } catch { return ""; }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isNonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isOptStr = (value: unknown): value is string | undefined => value === undefined || typeof value === "string";

const PHASES = new Set<AppDomainPhase>(["pending", "dns-ready", "route-ready", "ready", "blocked"]);
const PROVIDERS = new Set<string>(DOMAIN_PROVIDER_IDS);

export function parseAppDomainRecord(value: unknown): AppDomainRecord | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || !isNonEmpty(value.appId) || !isNonEmpty(value.hostname)
      || !PHASES.has(value.phase as AppDomainPhase) || typeof value.updatedAt !== "number"
      || (value.provider !== null && !PROVIDERS.has(String(value.provider)))) return null;
  return {
    appId: value.appId, hostname: value.hostname, phase: value.phase as AppDomainPhase,
    provider: value.provider === null ? null : (value.provider as DomainProviderId),
    updatedAt: value.updatedAt,
    ...(value.dnsAction === "created" || value.dnsAction === "updated" || value.dnsAction === "unchanged" ? { dnsAction: value.dnsAction } : {}),
    ...(value.routeAction === "created" || value.routeAction === "unchanged" ? { routeAction: value.routeAction } : {}),
    ...(value.error === undefined ? {} : { error: String(value.error).slice(0, 300) }),
    ...(isNonEmpty(value.localOrigin) ? { localOrigin: value.localOrigin } : {}),
    ...(typeof value.verifiedAt === "number" ? { verifiedAt: value.verifiedAt } : {}),
  };
}

const MANIFEST_KEYS = ["schema", "schemaVersion", "id", "version", "title", "description", "publisher", "presentation"];
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const plainText = (value: unknown, max: number, empty = false): value is string =>
  typeof value === "string" && value.length <= max && (empty || value.trim().length > 0)
  && !/[<>\u0000-\u001f\u007f]/.test(value);

/** Same admission rules as `validateConnectedAppManifest` on the server. */
export function parseConnectedAppManifest(raw: string): ConnectedAppManifest {
  if (new TextEncoder().encode(raw).byteLength > MANIFEST_MAX_BYTES) throw new Error("Manifest exceeds the 8 KiB limit.");
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("Manifest is not valid JSON."); }
  if (!isRecord(value)) throw new Error("Manifest must be a JSON object.");
  if (Object.keys(value).length !== MANIFEST_KEYS.length || Object.keys(value).some((key) => !MANIFEST_KEYS.includes(key))) {
    throw new Error("Manifest contains missing or unsupported fields.");
  }
  if (value.schema !== "urn:mso:connected-app:v1" || value.schemaVersion !== 1) throw new Error("Unsupported connected app manifest version.");
  if (typeof value.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value.id)) {
    throw new Error("Manifest ID must use lowercase letters, numbers and hyphens.");
  }
  if (typeof value.version !== "string" || value.version.length > 128 || !SEMVER.test(value.version)) {
    throw new Error("Manifest needs a semantic version, such as 1.0.0.");
  }
  if (!plainText(value.title, 120) || !plainText(value.description, 240, true) || !plainText(value.publisher, 120)) {
    throw new Error("Manifest title, description and publisher must be bounded plain text.");
  }
  if (value.presentation !== "embed" && value.presentation !== "tab") throw new Error("Manifest presentation must be embed or tab.");
  return {
    schema: "urn:mso:connected-app:v1", schemaVersion: 1, id: value.id, version: value.version,
    title: value.title.trim(), description: value.description.trim(), publisher: value.publisher.trim(),
    presentation: value.presentation,
  };
}

export function parseDiscoveredApp(value: unknown): DiscoveredApp | null {
  if (!isRecord(value) || !isNonEmpty(value.id) || !isNonEmpty(value.name)
      || typeof value.description !== "string" || typeof value.ownership !== "string"
      || typeof value.running !== "boolean" || typeof value.source !== "string"
      || typeof value.recommendedAction !== "string" || typeof value.hint !== "string"
      || !isOptStr(value.detectedEndpoint) || !isOptStr(value.detectedPath)
      || !isOptStr(value.containerName) || !isOptStr(value.managedAppId)) return null;
  return {
    id: value.id, name: value.name, description: value.description, ownership: value.ownership,
    running: value.running, source: value.source, recommendedAction: value.recommendedAction, hint: value.hint,
    ...(value.detectedEndpoint ? { detectedEndpoint: value.detectedEndpoint } : {}),
    ...(value.detectedPath ? { detectedPath: value.detectedPath } : {}),
    ...(value.containerName ? { containerName: value.containerName } : {}),
    ...(value.managedAppId ? { managedAppId: value.managedAppId } : {}),
  };
}

export function parseDiscoverySnapshot(value: unknown): DiscoverySnapshot | null {
  if (!isRecord(value) || !isNonEmpty(value.checkedAt) || typeof value.dockerAvailable !== "boolean"
      || !Array.isArray(value.apps)) return null;
  const apps = value.apps.map(parseDiscoveredApp);
  if (apps.some((app) => app === null)) return null;
  return { checkedAt: value.checkedAt, dockerAvailable: value.dockerAvailable, apps: apps as DiscoveredApp[] };
}

const CHECK_STATUS = new Set(["ok", "warn", "error"]);
export function parseProbeResult(value: unknown): ProbeResult | null {
  if (!isRecord(value) || typeof value.ok !== "boolean" || typeof value.summary !== "string"
      || !Array.isArray(value.checks)) return null;
  const mode = value.mode;
  if (mode !== "https-url" && mode !== "local-existing" && mode !== "ssh-tunnel") return null;
  const checks: ProbeCheck[] = [];
  for (const row of value.checks) {
    if (!isRecord(row) || typeof row.label !== "string" || typeof row.detail !== "string"
        || !CHECK_STATUS.has(String(row.status))) return null;
    checks.push({ label: row.label, status: row.status as ProbeCheck["status"], detail: row.detail });
  }
  const rec = isRecord(value.recommendation) ? value.recommendation : null;
  return {
    ok: value.ok, mode, summary: value.summary, checks,
    ...(rec ? {
      recommendation: {
        ...(rec.embedMode === "iframe" || rec.embedMode === "remote" ? { embedMode: rec.embedMode } : {}),
        ...(isNonEmpty(rec.suggestedUrl) ? { suggestedUrl: rec.suggestedUrl } : {}),
        ...(isNonEmpty(rec.tunnelCommand) ? { tunnelCommand: rec.tunnelCommand } : {}),
      },
    } : {}),
  };
}
