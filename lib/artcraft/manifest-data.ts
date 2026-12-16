import { RAW_SPECS_CORE } from "./manifest-core";
import { RAW_SPECS_EXTRA } from "./manifest-extra";
import type { ArtCraftManifestEntry, ArtCraftPlatformId, PlatformSupportState } from "./types";

export const ARTCRAFT_MANIFEST_VERSION = "2026.12.17-ac20-r1";
export const ARTCRAFT_DOWNLOAD_BASE = "https://github.com";

const LINUX_ONLY_PLATFORMS: Readonly<Record<ArtCraftPlatformId, PlatformSupportState>> = {
  "linux-x86_64": "supported",
  "linux-arm64": "untested",
  "darwin-arm64": "untested",
  "darwin-x86_64": "untested",
  "win32-x64": "untested",
};

export const ARTCRAFT_MANIFEST: readonly ArtCraftManifestEntry[] = [
  ...RAW_SPECS_CORE,
  ...RAW_SPECS_EXTRA,
].map((s) => ({
  id: s.id,
  name: s.name,
  priority: s.priority,
  category: s.category,
  repo: s.repo,
  version: s.version,
  archiveName: s.archiveName,
  archiveSha256: s.archiveSha256,
  downloadUrl: `${ARTCRAFT_DOWNLOAD_BASE}/${s.repo}/releases/download/${s.version}/${s.archiveName}`,
  binaryName: s.binaryName,
  licenseSummary: "Upstream release archive license/notice preserved during extraction",
  formats: s.formats,
  platformSupport: LINUX_ONLY_PLATFORMS,
  capabilities: s.caps.map(([action, description, maturity, note]) => ({
    action,
    description,
    maturity,
    ...(note ? { note } : {}),
  })),
  limitations: s.limits,
  maxArchiveBytes: 320 * 1024 * 1024,
  maxExtractBytes: 768 * 1024 * 1024,
  ...(s.previewCapHint ? { previewCapHint: s.previewCapHint } : {}),
}));
