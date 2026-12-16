import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtCraftManifestEntry } from "./types";

const hoisted = vi.hoisted(() => ({ apps: {} as Record<string, ArtCraftManifestEntry> }));
vi.mock("./manifest", () => ({
  ARTCRAFT_MANIFEST_VERSION: "test-1",
  currentArtCraftPlatform: () => "linux-x86_64",
  getArtCraftApp: (id: string) => hoisted.apps[id.trim().toLowerCase()],
  listArtCraftApps: () => Object.values(hoisted.apps),
}));
import { installAllArtCraft, installArtCraftApp, readInstallState, resolveVerifiedBinary, verifyArtCraftInstall } from "./installer";

const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "artcraft-installer-"));
let counter = 0;
afterAll(() => rmSync(tmpRoot, { recursive: true, force: true }));
beforeEach(() => { for (const key of Object.keys(hoisted.apps)) delete hoisted.apps[key]; });

const sha = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");
const newRoot = (): string => mkdtempSync(path.join(tmpRoot, "root-"));
const copy = (buf: Buffer) => async (_url: string, dest: string): Promise<void> => { await fs.writeFile(dest, buf); };

function entryFor(id: string, archiveSha256: string, version = "1.0.0"): ArtCraftManifestEntry {
  return {
    id, name: id, priority: "P0", category: "test", repo: "test/demo", version,
    archiveName: `${id}-${version}.tar.gz`, archiveSha256, downloadUrl: `https://example.invalid/${id}.tgz`,
    binaryName: id, licenseSummary: "MIT", formats: ["svg"],
    platformSupport: { "linux-x86_64": "supported", "linux-arm64": "unsupported", "darwin-arm64": "unsupported", "darwin-x86_64": "unsupported", "win32-x64": "unsupported" },
    capabilities: [], limitations: [], maxArchiveBytes: 10 * 1024 * 1024, maxExtractBytes: 10 * 1024 * 1024,
  };
}

function register(id: string, buf: Buffer, version = "1.0.0"): ArtCraftManifestEntry {
  hoisted.apps[id] = entryFor(id, sha(buf), version);
  return hoisted.apps[id];
}

function buildTar(files: Record<string, string>, symlinks: Record<string, string> = {}): Buffer {
  const dir = mkdtempSync(path.join(tmpRoot, `src-${++counter}-`));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, body, { mode: 0o644 });
  }
  for (const [rel, target] of Object.entries(symlinks)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    symlinkSync(target, full);
  }
  const out = path.join(tmpRoot, `archive-${counter}.tar.gz`);
  execFileSync("tar", ["-czf", out, "-C", dir, ...Object.keys(files), ...Object.keys(symlinks)]);
  return readFileSync(out);
}

function buildTraversalTar(): Buffer {
  const dir = mkdtempSync(path.join(tmpRoot, `trav-${++counter}-`));
  mkdirSync(path.join(dir, "evil"), { recursive: true });
  writeFileSync(path.join(dir, "evil", "escape.txt"), "pwn");
  const out = path.join(tmpRoot, `trav-${counter}.tar.gz`);
  execFileSync("tar", ["-czf", out, "-C", dir, "-P", "--transform", "s|^evil/|../|", "evil/escape.txt"]);
  return readFileSync(out);
}

const goodFiles = (id = "demo"): Record<string, string> => ({
  [`${id}/bin/${id}`]: `#!/bin/sh\necho "${id} 1.0.0"\n`,
  [`${id}/LICENSE`]: "MIT License\n",
  [`${id}/share/info.json`]: '{"ok":true}\n',
});

describe("artcraft installer", () => {
  it("installs a valid tarball, records hashes, preserves license and reuses cache", async () => {
    const root = newRoot();
    const buf = buildTar(goodFiles());
    const entry = register("demo", buf);
    let fetches = 0;
    const fetchArchive = async (_url: string, dest: string): Promise<void> => { fetches++; await fs.writeFile(dest, buf); };
    const rec = await installArtCraftApp("demo", { rootDir: root, fetchArchive });
    expect(rec.stage).toBe("runnable");
    expect(rec.archiveSha256).toBe(entry.archiveSha256);
    expect(rec.binaryRelPath).toBe("demo/bin/demo");
    expect(rec.binarySha256).toBe(sha(Buffer.from(goodFiles()["demo/bin/demo"])));
    expect(rec.licenseFiles).toEqual(["demo/LICENSE"]);
    expect(rec.assetFiles).toEqual(["demo/share/info.json"]);
    const resolved = await resolveVerifiedBinary("demo", root);
    expect(resolved).toMatchObject({ ok: true, version: "1.0.0", binarySha256: rec.binarySha256 });
    if (!resolved.ok) throw new Error("expected verified binary");
    expect((await fs.stat(resolved.binaryPath)).mode & 0o777).toBe(0o755);
    const rec2 = await installArtCraftApp("demo", { rootDir: root, fetchArchive });
    expect(rec2.stage).toBe("runnable");
    expect(fetches).toBe(1);
    const verified = await verifyArtCraftInstall("demo", { rootDir: root, runVersionProbe: true });
    expect(verified.stage).toBe("runnable");
    expect(verified.cliVersionOutput).toContain("demo 1.0.0");
  });

  it("rejects archive sha mismatch before extraction", async () => {
    const root = newRoot();
    const buf = buildTar(goodFiles());
    hoisted.apps.demo = entryFor("demo", "0".repeat(64));
    const rec = await installArtCraftApp("demo", { rootDir: root, fetchArchive: copy(buf) });
    expect(rec.stage).toBe("corrupted");
    expect(rec.error).toContain("HASH_MISMATCH");
    expect(await fs.stat(path.join(root, "apps", "demo", "1.0.0")).catch(() => null)).toBeNull();
    expect(await fs.stat(path.join(root, "downloads", "demo-1.0.0.tar.gz")).catch(() => null)).toBeNull();
  });

  it("rejects path traversal and symlink entries", async () => {
    const root = newRoot();
    const trav = buildTraversalTar();
    register("demo", trav);
    const rec = await installArtCraftApp("demo", { rootDir: root, fetchArchive: copy(trav) });
    expect(rec.stage).toBe("failed");
    expect(rec.error).toContain("Path traversal");
    expect(existsSync(path.join(root, "escape.txt"))).toBe(false);
    expect(existsSync(path.join(root, "apps", "demo", "1.0.0"))).toBe(false);
    const root2 = newRoot();
    const sym = buildTar(goodFiles(), { "demo/bin/link": "/etc/passwd" });
    register("demo", sym);
    const rec2 = await installArtCraftApp("demo", { rootDir: root2, fetchArchive: copy(sym) });
    expect(rec2.stage).toBe("failed");
    expect(rec2.error).toMatch(/Rejected tar entry type/);
  });

  it("detects tampered binary and missing license/assets and refuses to resolve", async () => {
    const root = newRoot();
    const buf = buildTar(goodFiles());
    register("demo", buf);
    const fetchArchive = copy(buf);
    await installArtCraftApp("demo", { rootDir: root, fetchArchive });
    const resolved = await resolveVerifiedBinary("demo", root);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) throw new Error("expected verified binary");
    await fs.writeFile(resolved.binaryPath, "#!/bin/sh\necho tampered\n");
    expect(await resolveVerifiedBinary("demo", root)).toMatchObject({ ok: false, code: "HASH_MISMATCH" });
    const corrupted = await verifyArtCraftInstall("demo", { rootDir: root });
    expect(corrupted.stage).toBe("corrupted");
    expect(corrupted.error).toContain("HASH_MISMATCH");
    const versionDir = path.join(root, "apps", "demo", "1.0.0");
    await installArtCraftApp("demo", { rootDir: root, fetchArchive });
    await fs.rm(path.join(versionDir, "demo", "LICENSE"));
    expect(await resolveVerifiedBinary("demo", root)).toMatchObject({ ok: false, code: "MISSING_ASSETS" });
    await installArtCraftApp("demo", { rootDir: root, fetchArchive });
    await fs.rm(path.join(versionDir, "demo", "share", "info.json"));
    expect(await resolveVerifiedBinary("demo", root)).toMatchObject({ ok: false, code: "MISSING_ASSETS" });
  });

  it("preserves previous good version when a corrupted update fails", async () => {
    const root = newRoot();
    const good = buildTar(goodFiles());
    register("demo", good);
    const rec = await installArtCraftApp("demo", { rootDir: root, fetchArchive: copy(good) });
    const before = await resolveVerifiedBinary("demo", root);
    expect(before.ok).toBe(true);
    const bad = Buffer.from("not a gzip archive");
    register("demo", bad);
    const failed = await installArtCraftApp("demo", { rootDir: root, fetchArchive: copy(bad) });
    expect(failed.stage).toBe("failed");
    const state = await readInstallState(root);
    expect(state.apps.demo.stage).toBe("runnable");
    expect(state.apps.demo.binarySha256).toBe(rec.binarySha256);
    expect(await resolveVerifiedBinary("demo", root)).toEqual(before);
  });

  it("installAll reports per-app errors without blocking remaining apps", async () => {
    const root = newRoot();
    const buf = buildTar(goodFiles());
    register("demo", buf);
    const res = await installAllArtCraft({ rootDir: root, appIds: ["missing", "demo"], fetchArchive: copy(buf) });
    expect(res.summary).toEqual({ total: 2, ok: 1, failed: 1 });
    expect(res.records.map((r) => r.stage)).toEqual(["failed", "runnable"]);
  });
});
