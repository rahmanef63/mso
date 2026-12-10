// Owner-private registry & asset loader for modular features installed under
// ~/.mso/features/<id>/. Enables independent feature updates without rebuilding
// or restarting the core MSO Next.js runtime.
import {
  cpSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { roleAtLeast, type DeviceRole } from "@/lib/auth/roles";
import {
  isValidFeatureId,
  isValidRelativeEntry,
  validateModularManifest,
  type ModularFeatureManifest,
  type ModularFeatureSnapshot,
} from "@/lib/contracts/modular-feature";
import {
  assertContained,
  hashPackageDistFiles,
  MAX_ASSET_BYTES,
  MAX_MANIFEST_BYTES,
  readRegularFileNoFollow,
  sha256Integrity,
} from "./package-fs";
import { ModularFeatureError } from "./modular-error";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

export { ModularFeatureError } from "./modular-error";

export function resolveFeaturesRoot(override?: string): string {
  const configured = override ?? process.env.MSO_FEATURES_DIR;
  if (configured && configured.trim()) return path.resolve(configured.trim());
  return path.join(os.homedir(), ".mso", "features");
}

function readManifestForDir(featureDir: string, expectedId: string): ModularFeatureManifest | null {
  const manifestPath = path.join(featureDir, "manifest.json");
  let bytes: Buffer;
  try {
    bytes = readRegularFileNoFollow(manifestPath, MAX_MANIFEST_BYTES);
  } catch {
    return null;
  }
  const parsed = JSON.parse(bytes.toString("utf8")) as unknown;
  const manifest = validateModularManifest(parsed);
  if (manifest.id !== expectedId) return null;
  const distDir = path.join(featureDir, "dist");
  const entryPath = path.join(distDir, manifest.entry);
  try {
    assertContained(distDir, entryPath);
  } catch {
    return null;
  }
  return manifest;
}

export function listModularFeatures(role: DeviceRole, rootOverride?: string): ModularFeatureSnapshot {
  const root = resolveFeaturesRoot(rootOverride);
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return { schemaVersion: 1, features: [] };
  }
  const features = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidFeatureId(entry.name)) continue;
    try {
      const manifest = readManifestForDir(path.join(root, entry.name), entry.name);
      if (!manifest || !roleAtLeast(role, manifest.minRole)) continue;
      features.push({
        id: manifest.id,
        version: manifest.version,
        title: manifest.title,
        description: manifest.description,
        slug: manifest.slug,
        minRole: manifest.minRole,
        entry: manifest.entry,
        defaultSize: manifest.defaultSize,
        integrity: manifest.integrity,
        updatedAt: manifest.updatedAt,
      });
    } catch {
      // Ignore malformed or untrusted package folders without breaking valid features.
    }
  }
  features.sort((a, b) => a.id.localeCompare(b.id));
  return { schemaVersion: 1, features };
}

export function readModularFeatureAsset(
  id: string,
  relPath: string,
  role: DeviceRole,
  rootOverride?: string,
): { bytes: Buffer; contentType: string; version: string } {
  if (!isValidFeatureId(id)) throw new ModularFeatureError("invalid_feature_id", 400);
  if (!isValidRelativeEntry(relPath)) throw new ModularFeatureError("invalid_asset_path", 400);
  const root = resolveFeaturesRoot(rootOverride);
  const featureDir = path.join(root, id);
  const manifest = readManifestForDir(featureDir, id);
  if (!manifest) throw new ModularFeatureError("feature_not_found", 404);
  if (!roleAtLeast(role, manifest.minRole)) throw new ModularFeatureError("role_forbidden", 403);

  const distDir = path.join(featureDir, "dist");
  const candidate = path.join(distDir, relPath);
  const bytes = readRegularFileNoFollow(candidate, MAX_ASSET_BYTES);
  const realAsset = assertContained(distDir, candidate);
  const actualDigest = sha256Integrity(bytes);
  if (relPath === manifest.entry) {
    const expectedEntry = manifest.files ? manifest.files[relPath] : manifest.integrity;
    if (!expectedEntry || expectedEntry !== manifest.integrity || actualDigest !== expectedEntry) {
      throw new ModularFeatureError("entry_integrity_mismatch", 500);
    }
  } else {
    if (!manifest.files) {
      throw new ModularFeatureError("asset_integrity_unverified", 500);
    }
    if (!Object.prototype.hasOwnProperty.call(manifest.files, relPath)) {
      throw new ModularFeatureError("asset_not_in_manifest", 403);
    }
    if (actualDigest !== manifest.files[relPath]) {
      throw new ModularFeatureError("asset_integrity_mismatch", 500);
    }
  }
  const ext = path.extname(realAsset).toLowerCase();
  return {
    bytes,
    contentType: MIME_TYPES[ext] ?? "application/octet-stream",
    version: manifest.version,
  };
}

export function installModularFeaturePackage(
  sourceDir: string,
  rootOverride?: string,
): ModularFeatureManifest {
  const srcManifestPath = path.join(sourceDir, "manifest.json");
  const srcDist = path.join(sourceDir, "dist");
  const raw = JSON.parse(readRegularFileNoFollow(srcManifestPath, MAX_MANIFEST_BYTES).toString("utf8")) as Record<string, unknown>;
  const entry = typeof raw.entry === "string" ? raw.entry : "index.html";
  if (!isValidRelativeEntry(entry)) throw new ModularFeatureError("invalid entry path", 400);
  const files = hashPackageDistFiles(srcDist);
  const entryDigest = files[entry];
  if (!entryDigest) throw new ModularFeatureError("asset_not_found", 404);

  const manifest = validateModularManifest({
    ...raw,
    schemaVersion: 1,
    entry,
    integrity: entryDigest,
    files,
    updatedAt: new Date().toISOString(),
  });

  const root = resolveFeaturesRoot(rootOverride);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const target = path.join(root, manifest.id);
  const staging = path.join(root, `.staging-${manifest.id}-${Date.now()}`);
  const backup = path.join(root, `.previous-${manifest.id}-${Date.now()}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true, mode: 0o700 });
  cpSync(srcDist, path.join(staging, "dist"), { recursive: true, dereference: false });
  writeFileSync(path.join(staging, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });

  let hadBackup = false;
  try {
    renameSync(target, backup);
    hadBackup = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") throw err;
  }
  try {
    renameSync(staging, target);
    if (hadBackup) rmSync(backup, { recursive: true, force: true });
  } catch (err) {
    if (hadBackup) renameSync(backup, target);
    rmSync(staging, { recursive: true, force: true });
    throw err;
  }
  return manifest;
}
