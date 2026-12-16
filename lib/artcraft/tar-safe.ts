// Safe tar inspection and extraction for ArtCraft archives (no shell, pre-validated entries).
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { isPathInside } from "./paths";

const execFileAsync = promisify(execFile);
const LICENSE_RE = /^(licen[cs]e|copying|notice|authors)([.-]|$)/i;
const ASSET_EXT_RE = /\.(ttf|otf|ttc|woff2?|png|jpe?g|gif|svg|webp|ico|wasm|json|css|map|dat|bin|glsl|vert|frag|obj|mtl|xml|yml|yaml|toml|csv)$/i;
const ASSET_DIRS = new Set(["assets", "share", "resources", "fonts", "templates", "lib", "data"]);

export class TarSafetyError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "TarSafetyError";
    this.code = code;
  }
}

export async function checkFreeDiskBytes(dir: string): Promise<number> {
  const st = await fs.statfs(dir);
  return Number(st.bavail) * Number(st.bsize);
}

function cleanEntryName(raw: string): string {
  if (!raw || raw.includes("\0")) throw new TarSafetyError("UNSAFE_PATH", "Tar entry contains NUL or empty name");
  if (raw.startsWith("/") || /^[A-Za-z]:[\\/]/.test(raw)) throw new TarSafetyError("ABSOLUTE_PATH", `Absolute tar path rejected: ${raw}`);
  const normalized = raw.replace(/\\/g, "/");
  const parts = normalized.split("/").filter((p) => p.length > 0 && p !== ".");
  if (parts.includes("..")) throw new TarSafetyError("PATH_TRAVERSAL", `Path traversal rejected: ${raw}`);
  return parts.join("/");
}

function classify(rel: string): { license: boolean; asset: boolean } {
  const parts = rel.split("/");
  const base = parts[parts.length - 1] ?? "";
  const license = LICENSE_RE.test(base);
  if (license) return { license: true, asset: false };
  const asset = parts.slice(0, -1).some((p) => ASSET_DIRS.has(p.toLowerCase())) || ASSET_EXT_RE.test(base);
  return { license: false, asset };
}

export async function inspectTarArchive(
  archivePath: string,
  limits: { maxExtractBytes: number; maxFiles?: number },
): Promise<{ entries: string[]; totalBytes: number; licenseFiles: string[]; assetFiles: string[] }> {
  const maxFiles = limits.maxFiles ?? 5000;
  let stdout = "";
  try {
    const res = await execFileAsync("tar", ["-tzvf", archivePath], { maxBuffer: 32 * 1024 * 1024 });
    stdout = String(res.stdout);
  } catch (err) {
    throw new TarSafetyError("TAR_INSPECT_FAILED", `Unable to inspect archive: ${(err as Error).message}`);
  }
  const entries: string[] = [];
  const licenseFiles: string[] = [];
  const assetFiles: string[] = [];
  let totalBytes = 0;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const kind = line[0];
    if (kind !== "-" && kind !== "d") {
      throw new TarSafetyError("UNSAFE_ENTRY_TYPE", `Rejected tar entry type "${kind}": ${line.slice(0, 120)}`);
    }
    const match = /^\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+(.+)$/.exec(line);
    if (!match) throw new TarSafetyError("TAR_PARSE_FAILED", `Unparseable tar entry: ${line.slice(0, 120)}`);
    const size = Number(match[1] ?? "0");
    const rel = cleanEntryName(match[2] ?? "");
    if (!rel) {
      if (kind === "d") continue;
      throw new TarSafetyError("UNSAFE_PATH", `Empty tar entry rejected: ${line.slice(0, 120)}`);
    }
    entries.push(rel);
    if (entries.length > maxFiles) throw new TarSafetyError("TOO_MANY_FILES", `Archive has more than ${maxFiles} entries`);
    if (kind === "-") {
      if (!Number.isFinite(size) || size < 0) throw new TarSafetyError("INVALID_SIZE", `Invalid size for ${rel}`);
      totalBytes += size;
      if (totalBytes > limits.maxExtractBytes) {
        throw new TarSafetyError("EXTRACT_TOO_LARGE", `Archive expands beyond ${limits.maxExtractBytes} bytes`);
      }
      const cls = classify(rel);
      if (cls.license) licenseFiles.push(rel);
      else if (cls.asset) assetFiles.push(rel);
    }
  }
  return { entries, totalBytes, licenseFiles, assetFiles };
}

async function verifyExtractedTree(dir: string, base: string, out: string[], depth = 0): Promise<void> {
  if (depth > 64) throw new TarSafetyError("TREE_TOO_DEEP", "Extracted tree too deep");
  for (const name of await fs.readdir(dir)) {
    const full = path.join(dir, name);
    if (!isPathInside(full, base)) throw new TarSafetyError("PATH_ESCAPE", `Extracted path escaped target: ${full}`);
    const st = await fs.lstat(full);
    if (st.isSymbolicLink()) throw new TarSafetyError("SYMLINK_REJECTED", `Symlink rejected after extraction: ${full}`);
    if (st.isDirectory()) await verifyExtractedTree(full, base, out, depth + 1);
    else if (st.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
    else throw new TarSafetyError("UNSAFE_ENTRY_TYPE", `Unsupported extracted node: ${full}`);
  }
}

export async function extractTarSafely(
  archivePath: string,
  targetDir: string,
  limits: { maxExtractBytes: number; maxFiles?: number },
): Promise<{ extractedFiles: string[]; licenseFiles: string[]; assetFiles: string[]; totalBytes: number }> {
  const inspected = await inspectTarArchive(archivePath, limits);
  await fs.mkdir(targetDir, { recursive: true, mode: 0o700 });
  try {
    await execFileAsync("tar", ["-xzf", archivePath, "-C", targetDir, "--no-same-owner", "--no-same-permissions"], {
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (err) {
    throw new TarSafetyError("TAR_EXTRACT_FAILED", `Unable to extract archive: ${(err as Error).message}`);
  }
  const extractedFiles: string[] = [];
  await verifyExtractedTree(targetDir, path.resolve(targetDir), extractedFiles);
  return {
    extractedFiles,
    licenseFiles: inspected.licenseFiles.filter((f) => extractedFiles.includes(f)),
    assetFiles: inspected.assetFiles.filter((f) => extractedFiles.includes(f)),
    totalBytes: inspected.totalBytes,
  };
}
