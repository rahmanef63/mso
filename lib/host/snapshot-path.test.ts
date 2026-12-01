import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertNoCredentialDescendants, isCredentialPath, resolveReadable, safeWritePath, sensitiveExcludes } from "./paths";

let root: string, archives: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "mso-snapshot-boundary-")); archives = path.join(root, "convex-snapshots");
  await mkdir(archives, { mode: 0o700 }); await writeFile(path.join(archives, "synthetic.zip"), "synthetic-auth-archive", { mode: 0o600 });
  vi.stubEnv("OS_INFRA_STORE", path.join(root, "infra.json"));
  vi.stubEnv("OS_FS_READ_ROOTS", root); vi.stubEnv("OS_FS_WRITE_ROOTS", root);
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }); });

it.each(["0", "1"])("protects relocated snapshot data from direct and recursive host access, sensitive=%s", async sensitive => {
  vi.stubEnv("OS_FS_ALLOW_SENSITIVE", sensitive);
  const archive = path.join(archives, "synthetic.zip");
  await expect(resolveReadable(archive)).rejects.toThrow(/credential/);
  await expect(safeWritePath(archive, true)).rejects.toThrow(/credential/);
  await expect(assertNoCredentialDescendants(root)).rejects.toThrow(/credential/);
  expect(sensitiveExcludes(root)).toContain("convex-snapshots/*");
  expect(isCredentialPath(path.join(root, "convex-snapshots-other", "notes.zip"))).toBe(false);
});

it("protects canonical paths and aliases when the relocated store has a directory alias", async () => {
  const alias = root + "-alias";
  await symlink(root, alias);
  try {
    vi.stubEnv("OS_INFRA_STORE", path.join(alias, "infra.json")); vi.stubEnv("OS_FS_ALLOW_SENSITIVE", "1");
    expect(isCredentialPath(path.join(archives, "synthetic.zip"))).toBe(true);
    await expect(resolveReadable(path.join(alias, "convex-snapshots", "synthetic.zip"))).rejects.toThrow(/credential/);
  } finally { await rm(alias); }
});
