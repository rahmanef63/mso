import type { ConvexSnapshotOperation, SnapshotInfo, SnapshotJob, SnapshotList } from "../../../../../lib/contracts/convex-snapshot.ts";
import { ApiError } from "../host-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { requestJson, isRecord } from "./integrations-workspace-api.ts";
import { validateIntegrationsSnapshot, type IntegrationConnectionSummary } from "./integrations-schema.ts";

export type { SnapshotInfo, SnapshotJob, SnapshotList };
export type SnapshotSelection = { user: string; connection: string };
const invalid = () => new ApiError("The snapshot response is invalid. Refresh saved snapshots and retry.", 502);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const errors: Record<string, string> = {
  snapshot_destination_not_empty: "The destination contains data. Choose an empty deployment; no import was submitted.",
  snapshot_source_is_destination: "Choose a destination different from the source deployment.",
  snapshot_connection_changed_prepare_again: "This connection changed after preview. Prepare a new preview with the current connection.",
  snapshot_import_outcome_unknown_check_status: "Submission outcome is uncertain. Check the saved import status; do not submit it again.",
  snapshot_import_already_submitted: "This import has already been submitted. Check its saved status.",
  snapshot_checksum_mismatch: "The private archive checksum changed. Export a new source snapshot before importing.",
  snapshot_import_not_completed: "The import is not complete. Check status before verifying retention.",
  convex_management_token_required: "Choose a Convex Cloud team-token or legacy personal-token connection.",
};

export function validateSnapshot(value: unknown): SnapshotInfo {
  if (!isRecord(value) || !text(value.id) || !text(value.connection) || !text(value.deploymentName)
    || !text(value.createdAt) || !count(value.bytes) || !hash(value.sha256) || !isRecord(value.inventory)) throw invalid();
  const inventory = value.inventory;
  if (!count(inventory.rows) || !count(inventory.files) || !hash(inventory.filesSha256) || !Array.isArray(inventory.tables)) throw invalid();
  const tables = inventory.tables.map(table => {
    if (!isRecord(table) || !text(table.name) || !count(table.rows) || !hash(table.idsSha256) || !hash(table.contentSha256)) throw invalid();
    return { name: table.name, rows: table.rows, idsSha256: table.idsSha256, contentSha256: table.contentSha256 };
  });
  return { id: value.id, connection: value.connection, deploymentName: value.deploymentName, createdAt: value.createdAt,
    bytes: value.bytes, sha256: value.sha256, inventory: { rows: inventory.rows, files: inventory.files, filesSha256: inventory.filesSha256, tables } };
}

export function validateSnapshotJob(value: unknown): SnapshotJob {
  if (!isRecord(value) || !["id", "connection", "deploymentName", "snapshotId", "destinationBackupId", "phase", "createdAt"].every(key => text(value[key]))
    || !["uploaded", "waiting_for_confirmation", "committing", "unknown", "in_progress", "completed", "failed"].includes(String(value.phase))
    || (value.verified !== undefined && typeof value.verified !== "boolean")
    || (value.mismatchedTables !== undefined && (!Array.isArray(value.mismatchedTables) || !value.mismatchedTables.every(text)))) throw invalid();
  return { id: String(value.id), connection: String(value.connection), deploymentName: String(value.deploymentName), snapshotId: String(value.snapshotId),
    destinationBackupId: String(value.destinationBackupId), phase: String(value.phase), createdAt: String(value.createdAt),
    ...(typeof value.verified === "boolean" ? { verified: value.verified } : {}),
    ...(Array.isArray(value.mismatchedTables) ? { mismatchedTables: value.mismatchedTables.map(String) } : {}) };
}

export function validateSnapshotList(value: unknown): SnapshotList {
  if (!isRecord(value) || !Array.isArray(value.snapshots) || !Array.isArray(value.imports)) throw invalid();
  return { snapshots: value.snapshots.map(validateSnapshot), imports: value.imports.map(validateSnapshotJob) };
}

export async function readSnapshotConnections(user: string, signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge()): Promise<IntegrationConnectionSummary[]> {
  const result = await requestJson("/api/v1/integrations?view=snapshot&user=" + encodeURIComponent(user),
    { method: "GET", label: "Snapshot connections" }, signal, fetcher, bridge);
  return validateIntegrationsSnapshot(result).connections.filter(row => row.user === user && row.provider === "convex"
    && row.source === "direct" && ["team", "personal"].includes(row.authMethod));
}

export type SnapshotSources = {
  /** Connections that can actually drive the snapshot management API. */
  eligible: IntegrationConnectionSummary[];
  /** Deploy-key-only connections: usable for deploys, not for export/import. */
  deployKeyOnly: IntegrationConnectionSummary[];
};

/**
 * Split one owner's Convex Cloud connections by whether they can manage snapshots.
 *
 * Snapshot export/import creates an ephemeral deploy key through the Convex
 * management API, which needs a team access token (or a legacy personal token). A
 * deployment key cannot call that API, so an owner who only saved a deploy key must
 * be told the exact prerequisite instead of being shown an empty picker.
 */
export async function readSnapshotSources(user: string, signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge()): Promise<SnapshotSources> {
  const result = await requestJson("/api/v1/integrations?view=snapshot&user=" + encodeURIComponent(user),
    { method: "GET", label: "Snapshot connections" }, signal, fetcher, bridge);
  const rows = validateIntegrationsSnapshot(result).connections.filter(row => row.user === user && row.provider === "convex"
    && row.source === "direct");
  return {
    eligible: rows.filter(row => ["team", "personal"].includes(row.authMethod)),
    deployKeyOnly: rows.filter(row => row.authMethod === "deployment"),
  };
}

export async function executeSnapshot(selection: SnapshotSelection, operation: ConvexSnapshotOperation, args: Record<string, string>, signal: AbortSignal,
  fetcher = fetch, bridge: ShellBridge = detectShellBridge()): Promise<unknown> {
  const safeFetcher: typeof fetch = async (input, init) => {
    const response = await fetcher(input, init);
    if (!response.ok) {
      const failure: unknown = await response.clone().json().catch(() => null);
      if (isRecord(failure) && typeof failure.error === "string" && Object.hasOwn(errors, failure.error)) {
        throw new ApiError(errors[failure.error], response.status);
      }
    }
    return response;
  };
  const payload = await requestJson("/api/v1/integrations", { method: "POST", label: "Snapshot operation", timeoutMs: 180_000,
    body: { mode: "execute", ...selection, provider: "convex", operation, arguments: args, confirm: true } }, signal, safeFetcher, bridge);
  if (!isRecord(payload) || !("result" in payload)) throw invalid();
  return payload.result;
}
