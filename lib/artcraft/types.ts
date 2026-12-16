// Shared contracts for MSO x ArtCraft Complete (20 local CLIs + Universal Preview).
export type ArtCraftPriority = "P0" | "P1" | "P2" | "P3" | "P4" | "P5";
export type ArtCraftPlatformId = "linux-x86_64" | "linux-arm64" | "darwin-arm64" | "darwin-x86_64" | "win32-x64";
export type PlatformSupportState = "supported" | "untested" | "unsupported";
export type CapabilityMaturity = "verified" | "experimental" | "unavailable";
export type InstallStage = "registered" | "installed" | "runnable" | "verified" | "corrupted" | "failed";
export type ExecutionEngine = "pure-code" | "artcraft";
export type PreviewRenderKind = "image" | "svg" | "pdf-pages" | "table" | "slides" | "audio" | "video" | "cad" | "3d" | "text" | "unavailable";
export type ArtCraftJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "blocked";

export interface ArtCraftCapabilityEntry {
  readonly action: string;
  readonly description: string;
  readonly maturity: CapabilityMaturity;
  readonly note?: string;
}

export interface ArtCraftManifestEntry {
  readonly id: string;
  readonly name: string;
  readonly priority: ArtCraftPriority;
  readonly category: string;
  readonly repo: string;
  readonly version: string;
  readonly archiveName: string;
  readonly archiveSha256: string;
  readonly downloadUrl: string;
  readonly binaryName: string;
  readonly licenseSummary: string;
  readonly formats: readonly string[];
  readonly platformSupport: Readonly<Record<ArtCraftPlatformId, PlatformSupportState>>;
  readonly capabilities: readonly ArtCraftCapabilityEntry[];
  readonly limitations: readonly string[];
  readonly maxArchiveBytes: number;
  readonly maxExtractBytes: number;
  readonly previewCapHint?: string;
}

export interface ArtCraftInstallRecord {
  appId: string;
  version: string;
  stage: InstallStage;
  archiveSha256: string;
  binaryRelPath?: string;
  binarySha256?: string;
  binaryBytes?: number;
  licenseFiles: string[];
  assetFiles: string[];
  installedAt?: string;
  verifiedAt?: string;
  cliVersionOutput?: string;
  sampleVerified?: boolean;
  sampleNote?: string;
  missingDeps?: string[];
  error?: string;
}

export interface ArtCraftInstallStateFile {
  schemaVersion: 1;
  manifestVersion: string;
  platform: string;
  updatedAt: string;
  apps: Record<string, ArtCraftInstallRecord>;
}

export interface MemoryMeasurement {
  timestamp: string;
  combinedCapMiB: number;
  workerMaxCapMiB: number;
  hostTotalMiB: number;
  hostAvailableMiB: number;
  osReserveMiB: number;
  msoBaselineRssMiB: number;
  cgroupCurrentMiB: number | null;
  cgroupMaxMiB: number | null;
  cgroupHeadroomMiB: number | null;
  availableWorkerMiB: number;
  hardLimitMechanism: "systemd-cgroup-v2" | "none";
  hardLimitAvailable: boolean;
  idleArtcraftPids: number[];
  admissible: boolean;
  blockReason?: string;
}

export interface JobMemoryTelemetry {
  beforeMiB: number;
  peakMiB: number;
  afterMiB: number;
  limitMiB: number;
  mechanism: "systemd-cgroup-v2" | "none";
  durationMs: number;
  childCountPeak: number;
  reapedCleanly: boolean;
  oomKilled?: boolean;
}

export interface RoutingDecision {
  engine: ExecutionEngine;
  appId: string | null;
  action: string;
  reason: string;
  policySource: "vea" | "local-policy" | "explicit-override";
  fidelity: "standard" | "high";
  allowed: boolean;
  blockReason?: string;
  fallbackHint?: string;
  previewCaps: { imageMaxPx: number; videoPosterHeightPx: number; textureResolutionPx: number };
}

export interface ArtCraftJobRequest {
  action: string;
  appId?: string;
  inputPath?: string;
  outputPath?: string;
  params?: Record<string, unknown>;
  preferEngine?: ExecutionEngine;
  fidelity?: "standard" | "high";
  idempotencyKey?: string;
  tenantId?: string;
  projectId?: string;
  actor?: string;
  timeoutMs?: number;
  allowUnguardedMemory?: boolean;
}

export interface ArtCraftArtifactRef {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  width?: number;
  height?: number;
  pageCount?: number;
  kind: PreviewRenderKind;
  artifactUrl?: string;
}

export interface ArtCraftRevisionRecord {
  revisionId: string;
  createdAt: string;
  tenantId: string;
  projectId: string;
  sourcePath: string;
  sourceSha256: string;
  outputPath: string;
  outputSha256: string;
  engine: ExecutionEngine;
  appId: string | null;
  toolVersion: string;
  action: string;
  jobId: string;
  sizeBytes: number;
  summary: string;
}

export interface ArtCraftJobRecord {
  id: string;
  idempotencyKey?: string;
  status: ArtCraftJobStatus;
  engine: ExecutionEngine;
  appId: string | null;
  toolVersion: string;
  action: string;
  tenantId: string;
  projectId: string;
  actor: string;
  inputPath?: string;
  outputPath?: string;
  revisionId?: string;
  progress: number;
  progressMessage: string;
  reason: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  exitCode?: number | null;
  pid?: number | null;
  errorCode?: string;
  errorMessage?: string;
  memory?: JobMemoryTelemetry;
  artifacts?: ArtCraftArtifactRef[];
  result?: Record<string, unknown>;
}

export interface UniversalPreviewPayload {
  cacheKey: string;
  cached: boolean;
  tenantId: string;
  projectId: string;
  sourcePath: string;
  sourceName: string;
  sourceSha256: string;
  sourceSizeBytes: number;
  kind: PreviewRenderKind;
  engine: ExecutionEngine;
  appId: string | null;
  toolVersion: string;
  status: "ready" | "queued" | "running" | "error" | "unavailable";
  jobId?: string;
  progress?: number;
  reason: string;
  error?: string;
  artifacts: ArtCraftArtifactRef[];
  table?: { columns: string[]; rows: string[][]; totalRows: number; truncated: boolean };
  textPreview?: string;
  sanitizedSvg?: string;
  revisions: ArtCraftRevisionRecord[];
  createdAt: string;
}

export interface ArtCraftAdapterCommand {
  argv: string[];
  expectedOutputFile?: string;
  outputDirMode?: boolean;
  outputKind: PreviewRenderKind;
  summary: string;
}
