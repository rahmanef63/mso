// Local ArtCraft CLI installer: cache-aware download, verified extraction, atomic swap and rollback.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { ARTCRAFT_MANIFEST_VERSION, currentArtCraftPlatform, getArtCraftApp, listArtCraftApps } from "./manifest";
import { atomicWriteJson, ensureArtCraftDirs, getArtCraftDirs, isPathInside, sha256File } from "./paths";
import { checkFreeDiskBytes, extractTarSafely } from "./tar-safe";
import type { ArtCraftInstallRecord, ArtCraftInstallStateFile, ArtCraftManifestEntry } from "./types";

const execFileAsync = promisify(execFile);
type VerifyOk = { ok: true; binaryPath: string; version: string; binarySha256: string };
type VerifyErr = { ok: false; code: string; reason: string };
type InstallOpts = { rootDir?: string; minFreeDiskBytes?: number; fetchArchive?: (url: string, destPartPath: string) => Promise<void>; skipDownloadIfCached?: boolean };
type AllOpts = { rootDir?: string; appIds?: string[]; fetchArchive?: (url: string, destPartPath: string) => Promise<void> };
const errMsg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const makeRecord = (appId: string, version: string, stage: ArtCraftInstallRecord["stage"], archiveSha256: string, error?: string): ArtCraftInstallRecord =>
  ({ appId, version, stage, archiveSha256, licenseFiles: [], assetFiles: [], error });

export async function readInstallState(overrideRoot?: string): Promise<ArtCraftInstallStateFile> {
  const dirs = getArtCraftDirs(overrideRoot), now = new Date().toISOString();
  const fallback: ArtCraftInstallStateFile = { schemaVersion: 1, manifestVersion: ARTCRAFT_MANIFEST_VERSION, platform: currentArtCraftPlatform(), updatedAt: now, apps: {} };
  try {
    const parsed = JSON.parse(await fs.readFile(dirs.installStateFile, "utf8")) as Partial<ArtCraftInstallStateFile> | null;
    if (!parsed || typeof parsed !== "object" || typeof parsed.apps !== "object" || parsed.apps === null) return fallback;
    const manifestVersion = typeof parsed.manifestVersion === "string" ? parsed.manifestVersion : fallback.manifestVersion;
    const platform = typeof parsed.platform === "string" ? parsed.platform : fallback.platform;
    const updatedAt = typeof parsed.updatedAt === "string" ? parsed.updatedAt : now;
    return { schemaVersion: 1, manifestVersion, platform, updatedAt, apps: parsed.apps as Record<string, ArtCraftInstallRecord> };
  } catch { return fallback; }
}

async function persistRecord(rootDir: string | undefined, appId: string, rec: ArtCraftInstallRecord): Promise<void> {
  const state = await readInstallState(rootDir);
  state.apps[appId] = rec; state.updatedAt = new Date().toISOString();
  await atomicWriteJson(getArtCraftDirs(rootDir).installStateFile, state);
}

async function verifyRecord(entry: ArtCraftManifestEntry, rec: ArtCraftInstallRecord, overrideRoot?: string): Promise<VerifyOk | VerifyErr> {
  const versionDir = path.join(getArtCraftDirs(overrideRoot).apps, entry.id, rec.version);
  const binaryPath = path.join(versionDir, rec.binaryRelPath ?? "");
  if (!rec.binaryRelPath || !isPathInside(binaryPath, versionDir)) return { ok: false, code: "PATH_ESCAPE", reason: "Missing or escaping binary path" };
  const lst = await fs.lstat(binaryPath).catch(() => null);
  if (!lst || lst.isSymbolicLink() || !lst.isFile()) return { ok: false, code: "MISSING_BINARY", reason: `Binary missing: ${rec.binaryRelPath}` };
  for (const rel of [...rec.licenseFiles, ...rec.assetFiles]) {
    const full = path.join(versionDir, rel), st = await fs.lstat(full).catch(() => null);
    if (!isPathInside(full, versionDir) || !st || st.isSymbolicLink() || !st.isFile()) return { ok: false, code: "MISSING_ASSETS", reason: `Missing license/asset: ${rel}` };
  }
  const sha = await sha256File(binaryPath);
  if (sha !== rec.binarySha256) return { ok: false, code: "HASH_MISMATCH", reason: "Binary sha256 differs from install record" };
  try { await fs.access(binaryPath, fs.constants.X_OK); } catch { return { ok: false, code: "NOT_EXECUTABLE", reason: "Binary is not executable" }; }
  return { ok: true, binaryPath, version: rec.version, binarySha256: sha };
}

export async function resolveVerifiedBinary(appId: string, overrideRoot?: string): Promise<VerifyOk | VerifyErr> {
  const entry = getArtCraftApp(appId);
  if (!entry) return { ok: false, code: "UNKNOWN_APP", reason: `Unknown ArtCraft app: ${appId}` };
  const rec = (await readInstallState(overrideRoot)).apps[entry.id];
  if (!rec) return { ok: false, code: "NOT_INSTALLED", reason: `App is not installed: ${entry.id}` };
  return verifyRecord(entry, rec, overrideRoot);
}

function parseMissingDeps(text: string): string[] {
  const missing: string[] = [];
  for (const line of text.split(/\r?\n/)) { const m = /^\s*(\S+)\s+=>\s+not found/i.exec(line); if (m?.[1] && !missing.includes(m[1])) missing.push(m[1]); }
  return missing;
}

export async function checkBinaryDeps(binaryPath: string): Promise<{ ok: boolean; missingDeps: string[] }> {
  try {
    const res = await execFileAsync("ldd", [binaryPath], { timeout: 5000, maxBuffer: 4 * 1024 * 1024 });
    const missingDeps = parseMissingDeps(`${res.stdout}\n${res.stderr}`);
    return { ok: missingDeps.length === 0, missingDeps };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; code?: unknown; message?: string };
    const text = `${e.stdout ?? ""}\n${e.stderr ?? ""}\n${e.message ?? ""}`;
    if (/not a dynamic executable|statically linked|not a regular file/i.test(text) || e.code === "ENOENT") return { ok: true, missingDeps: [] };
    const missingDeps = parseMissingDeps(text);
    return missingDeps.length > 0 ? { ok: false, missingDeps } : { ok: false, missingDeps: [`ldd_failed_${String(e.code ?? "error")}`] };
  }
}

async function downloadArchive(entry: ArtCraftManifestEntry, dest: string): Promise<void> {
  const res = await fetch(entry.downloadUrl);
  if (!res.ok) throw new Error(`DOWNLOAD_FAILED: HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(len) && len > entry.maxArchiveBytes) throw new Error(`ARCHIVE_TOO_LARGE: ${len}`);
  const handle = await fs.open(dest, "w", 0o600);
  let total = 0;
  const writeChunk = async (chunk: Uint8Array) => { total += chunk.byteLength; if (total > entry.maxArchiveBytes) throw new Error(`ARCHIVE_TOO_LARGE: exceeds ${entry.maxArchiveBytes} bytes`); await handle.write(chunk); };
  try {
    if (!res.body) { await writeChunk(Buffer.from(await res.arrayBuffer())); return; }
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      try { await writeChunk(value); } catch (err) { await reader.cancel().catch(() => {}); throw err; }
    }
  } finally { await handle.close(); }
}

async function findBinary(root: string, binaryName: string): Promise<string | null> {
  const all = await fs.readdir(root, { recursive: true }).catch(() => [] as string[]);
  const candidates = all.map(String).filter((rel) => rel.split(path.sep).length <= 3 && path.basename(rel) === binaryName);
  candidates.sort((a, b) => a.split(path.sep).length - b.split(path.sep).length || a.localeCompare(b));
  for (const rel of candidates) {
    const full = path.join(root, rel), st = await fs.lstat(full).catch(() => null);
    if (st?.isFile() && !st.isSymbolicLink()) return full;
  }
  return null;
}

export async function installArtCraftApp(appId: string, opts: InstallOpts = {}): Promise<ArtCraftInstallRecord> {
  const entry = getArtCraftApp(appId);
  if (!entry) return makeRecord(appId, "unknown", "failed", "", `UNKNOWN_APP: ${appId}`);
  let stagingDir: string | undefined;
  try {
    const dirs = await ensureArtCraftDirs(opts.rootDir);
    const free = await checkFreeDiskBytes(dirs.root), minFree = opts.minFreeDiskBytes ?? 512 * 1024 * 1024;
    if (free < minFree) throw new Error(`INSUFFICIENT_DISK: require ${minFree} free bytes, found ${free}`);
    const archivePath = path.join(dirs.downloads, entry.archiveName), expectedSha = entry.archiveSha256.toLowerCase();
    let cached = false;
    const existing = await fs.stat(archivePath).catch(() => null);
    if (existing?.isFile()) {
      if ((await sha256File(archivePath)) === expectedSha) cached = true;
      else if (opts.skipDownloadIfCached) throw new Error("HASH_MISMATCH: cached archive sha256 does not match manifest");
    }
    if (!cached) {
      const partPath = `${archivePath}.part-${randomUUID()}`;
      try {
        if (opts.fetchArchive) await opts.fetchArchive(entry.downloadUrl, partPath);
        else await downloadArchive(entry, partPath);
        const partSha = await sha256File(partPath);
        if (partSha !== expectedSha) throw new Error(`HASH_MISMATCH: archive sha256 ${partSha}`);
        await fs.rename(partPath, archivePath);
      } catch (err) { await fs.rm(partPath, { force: true }).catch(() => {}); throw err; }
    }
    const appDir = path.join(dirs.apps, entry.id);
    await fs.mkdir(appDir, { recursive: true, mode: 0o700 });
    stagingDir = path.join(appDir, `.staging-${randomUUID()}`);
    const extraction = await extractTarSafely(archivePath, stagingDir, { maxExtractBytes: entry.maxExtractBytes });
    const binaryPath = await findBinary(stagingDir, entry.binaryName);
    if (!binaryPath) throw new Error(`MISSING_BINARY: ${entry.binaryName} not found in archive`);
    const relBinary = path.relative(stagingDir, binaryPath).split(path.sep).join("/");
    await fs.chmod(binaryPath, 0o755);
    const binarySha256 = await sha256File(binaryPath), binaryBytes = (await fs.stat(binaryPath)).size;
    const deps = await checkBinaryDeps(binaryPath), now = new Date().toISOString();
    const rec: ArtCraftInstallRecord = { appId: entry.id, version: entry.version, stage: deps.ok ? "runnable" : "installed", archiveSha256: expectedSha, binaryRelPath: relBinary, binarySha256, binaryBytes, licenseFiles: extraction.licenseFiles, assetFiles: extraction.assetFiles, installedAt: now, verifiedAt: now, missingDeps: deps.ok ? undefined : deps.missingDeps };
    const versionDir = path.join(appDir, entry.version), bakDir = `${versionDir}.bak-${randomUUID()}`;
    let hadOld = false, swapped = false;
    try {
      if (await fs.lstat(versionDir).catch(() => null)) { await fs.rename(versionDir, bakDir); hadOld = true; }
      await fs.rename(stagingDir, versionDir); swapped = true;
      await persistRecord(opts.rootDir, entry.id, rec);
    } catch (err) {
      if (swapped) await fs.rm(versionDir, { recursive: true, force: true }).catch(() => {});
      if (hadOld) await fs.rename(bakDir, versionDir).catch(() => {});
      throw err;
    }
    await fs.rm(bakDir, { recursive: true, force: true }).catch(() => {});
    return rec;
  } catch (err) {
    const message = errMsg(err);
    const failed = makeRecord(entry.id, entry.version, message.startsWith("HASH_MISMATCH") ? "corrupted" : "failed", entry.archiveSha256, message);
    const prev = (await readInstallState(opts.rootDir)).apps[entry.id];
    if (!prev || prev.stage === "failed" || prev.stage === "corrupted") await persistRecord(opts.rootDir, entry.id, failed).catch(() => {});
    return failed;
  } finally { if (stagingDir) await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {}); }
}

export async function installAllArtCraft(opts: AllOpts = {}): Promise<{ records: ArtCraftInstallRecord[]; summary: { total: number; ok: number; failed: number } }> {
  const ids = opts.appIds ?? listArtCraftApps().map((app) => app.id), records: ArtCraftInstallRecord[] = [];
  for (const appId of ids) {
    try { records.push(await installArtCraftApp(appId, { rootDir: opts.rootDir, fetchArchive: opts.fetchArchive })); }
    catch (err) { const entry = getArtCraftApp(appId); records.push(makeRecord(appId, entry?.version ?? "unknown", "failed", entry?.archiveSha256 ?? "", errMsg(err))); }
  }
  const failed = records.filter((r) => r.stage === "failed" || r.stage === "corrupted").length;
  return { records, summary: { total: records.length, ok: records.length - failed, failed } };
}

export async function verifyArtCraftInstall(appId: string, opts: { rootDir?: string; runVersionProbe?: boolean } = {}): Promise<ArtCraftInstallRecord> {
  const entry = getArtCraftApp(appId);
  if (!entry) return makeRecord(appId, "unknown", "failed", "", `UNKNOWN_APP: ${appId}`);
  const existing = (await readInstallState(opts.rootDir)).apps[entry.id];
  if (!existing) return makeRecord(entry.id, entry.version, "corrupted", entry.archiveSha256, "NOT_INSTALLED");
  const now = new Date().toISOString(), check = await verifyRecord(entry, existing, opts.rootDir);
  if (!check.ok) {
    const rec: ArtCraftInstallRecord = { ...existing, stage: "corrupted", verifiedAt: now, error: `${check.code}: ${check.reason}` };
    await persistRecord(opts.rootDir, entry.id, rec); return rec;
  }
  const deps = await checkBinaryDeps(check.binaryPath);
  if (!deps.ok) {
    const rec: ArtCraftInstallRecord = { ...existing, stage: "installed", verifiedAt: now, missingDeps: deps.missingDeps, error: `MISSING_DEPS: ${deps.missingDeps.join(", ")}` };
    await persistRecord(opts.rootDir, entry.id, rec); return rec;
  }
  let rec: ArtCraftInstallRecord = { ...existing, stage: "runnable", verifiedAt: now, missingDeps: undefined, error: undefined };
  if (opts.runVersionProbe) {
    try {
      const res = await execFileAsync(check.binaryPath, ["--version"], { timeout: 5000, shell: false, maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/tmp", LANG: "C" } });
      const out = `${res.stdout}${res.stderr}`.trim().split(/\r?\n/)[0]?.slice(0, 200) ?? "";
      rec = { ...rec, cliVersionOutput: out };
    } catch (err) { rec = { ...rec, stage: "installed", error: `VERSION_PROBE_FAILED: ${errMsg(err)}` }; }
  }
  await persistRecord(opts.rootDir, entry.id, rec);
  return rec;
}
