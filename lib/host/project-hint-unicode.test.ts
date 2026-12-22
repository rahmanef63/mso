import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveProjectHint } from "./projects";

let root = "";
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-hint-")));
  vi.stubEnv("OS_FS_READ_ROOTS", root);
  for (const name of ["alpha", "проект", "日本語"]) await fs.mkdir(path.join(root, name));
});
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

it("never answers an unknown hint with a project whose name has no Latin characters", async () => {
  expect(await resolveProjectHint("missing-service")).toBeNull();
});
it("resolves a non-Latin name exactly, and only when it exists", async () => {
  expect(await resolveProjectHint("日本語")).toMatchObject({ name: "日本語", matchedBy: "name" });
  expect(await resolveProjectHint("проект")).toMatchObject({ name: "проект", matchedBy: "name" });
  expect(await resolveProjectHint("другой")).toBeNull();
});
it("keeps the exact-name probe from accepting a path", async () => {
  for (const hint of ["..", "日本語/..", "\0"]) expect(await resolveProjectHint(hint), hint).toBeNull();
});
