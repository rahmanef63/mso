import { ARTCRAFT_MANIFEST, ARTCRAFT_MANIFEST_VERSION } from "./manifest-data";
import type { ArtCraftManifestEntry, ArtCraftPlatformId, ArtCraftPriority, PlatformSupportState } from "./types";

export { ARTCRAFT_MANIFEST, ARTCRAFT_MANIFEST_VERSION };

const BY_ID: ReadonlyMap<string, ArtCraftManifestEntry> = new Map(
  ARTCRAFT_MANIFEST.map((entry) => [entry.id, entry]),
);

export function currentArtCraftPlatform(): ArtCraftPlatformId | "unknown" {
  if (process.platform === "linux" && process.arch === "x64") return "linux-x86_64";
  if (process.platform === "linux" && process.arch === "arm64") return "linux-arm64";
  if (process.platform === "darwin" && process.arch === "arm64") return "darwin-arm64";
  if (process.platform === "darwin" && process.arch === "x64") return "darwin-x86_64";
  if (process.platform === "win32" && process.arch === "x64") return "win32-x64";
  return "unknown";
}

export function platformSupportFor(entry: ArtCraftManifestEntry): {
  platform: ArtCraftPlatformId | "unknown";
  status: PlatformSupportState;
  tested: boolean;
} {
  const platform = currentArtCraftPlatform();
  if (platform === "unknown") {
    return { platform, status: "unsupported", tested: false };
  }
  const status = entry.platformSupport[platform];
  return { platform, status, tested: status === "supported" };
}

export function getArtCraftApp(id: string): ArtCraftManifestEntry | undefined {
  return BY_ID.get(id.trim().toLowerCase());
}

export function listArtCraftApps(): readonly ArtCraftManifestEntry[] {
  return ARTCRAFT_MANIFEST;
}

export function searchArtCraftApps(filter: {
  query?: string;
  priority?: ArtCraftPriority;
  format?: string;
  category?: string;
} = {}): ArtCraftManifestEntry[] {
  const q = filter.query?.trim().toLowerCase() ?? "";
  const fmt = filter.format?.trim().toLowerCase().replace(/^\./, "") ?? "";
  const cat = filter.category?.trim().toLowerCase() ?? "";
  return ARTCRAFT_MANIFEST.filter((app) => {
    if (filter.priority && app.priority !== filter.priority) return false;
    if (cat && app.category.toLowerCase() !== cat) return false;
    if (fmt && !app.formats.includes(fmt)) return false;
    if (!q) return true;
    const hay = `${app.id} ${app.name} ${app.category} ${app.formats.join(" ")} ${app.repo}`.toLowerCase();
    return hay.includes(q);
  });
}

export function findAppsForExtension(ext: string): ArtCraftManifestEntry[] {
  const clean = ext.trim().toLowerCase().replace(/^\./, "");
  if (!clean) return [];
  return ARTCRAFT_MANIFEST.filter((app) => app.formats.includes(clean));
}
