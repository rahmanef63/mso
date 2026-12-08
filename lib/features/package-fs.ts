import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { isValidRelativeEntry } from "@/lib/contracts/modular-feature";
import { ModularFeatureError } from "./modular-error";

// Low-level, race-free filesystem helpers for installed modular feature
// packages: no symlink following, explicit size ceilings, and full-tree hashing
// so a package's dist cannot change after its integrity was recorded.

export const MAX_MANIFEST_BYTES = 64 * 1024;
export const MAX_ASSET_BYTES = 5 * 1024 * 1024;
export const MAX_PACKAGE_FILES = 500;

export function sha256Integrity(bytes: Buffer): string {
  return `sha256-${createHash("sha256").update(bytes).digest("hex")}`;
}

export function assertContained(baseDir: string, targetPath: string): string {
  const baseReal = realpathSync(/* turbopackIgnore: true */ baseDir);
  const targetReal = realpathSync(/* turbopackIgnore: true */ targetPath);
  const rel = path.relative(baseReal, targetReal);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ModularFeatureError("asset_path_outside_package", 403);
  }
  return targetReal;
}

/**
 * Race-free file read: opens once with O_NOFOLLOW, validates type/size on the
 * open file descriptor via fstatSync, and reads directly from that descriptor.
 */
export function readRegularFileNoFollow(filePath: string, maxBytes: number): Buffer {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let fd: number;
  try {
    fd = openSync(/* turbopackIgnore: true */ filePath, flags);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") throw new ModularFeatureError("asset_not_found", 404);
    if (code === "ELOOP") throw new ModularFeatureError("asset_path_outside_package", 403);
    throw new ModularFeatureError("asset_unreadable", 400);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) {
      throw new ModularFeatureError("asset_unreadable", 413);
    }
    const buf = Buffer.allocUnsafe(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const n = readSync(fd, buf, offset, stat.size - offset, offset);
      if (n <= 0) break;
      offset += n;
    }
    return offset === stat.size ? buf : buf.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

/** Hash every regular file under `distDir`, rejecting symlinks and unsafe names. */
export function hashPackageDistFiles(distDir: string): Record<string, string> {
  const entries: Array<[string, string]> = [];
  const walk = (dir: string, prefix: string) => {
    for (const item of readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) {
        throw new ModularFeatureError("asset_path_outside_package", 403);
      }
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      const full = path.join(/* turbopackIgnore: true */ dir, item.name);
      if (item.isDirectory()) {
        assertContained(distDir, full);
        walk(full, rel);
        continue;
      }
      if (!item.isFile()) {
        throw new ModularFeatureError("asset_unreadable", 400);
      }
      if (entries.length >= MAX_PACKAGE_FILES) {
        throw new ModularFeatureError("package_too_many_files", 413);
      }
      if (!isValidRelativeEntry(rel)) {
        throw new ModularFeatureError("invalid_asset_path", 400);
      }
      const bytes = readRegularFileNoFollow(full, MAX_ASSET_BYTES);
      assertContained(distDir, full);
      entries.push([rel, sha256Integrity(bytes)]);
    }
  };
  walk(distDir, "");
  entries.sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries);
}
