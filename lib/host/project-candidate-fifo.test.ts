import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { candidateEntriesFromSeed } from "./project-candidate-index-cache";

let root = "";
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-seed-")));
  vi.stubEnv("OS_FS_READ_ROOTS", root);
});
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

it("skips a named pipe instead of waiting for a writer that never comes", async () => {
  const pipe = path.join(root, "pipe");
  execFileSync("mkfifo", [pipe]);
  await fs.writeFile(path.join(root, "a.txt"), "x");
  // A writer released after the assertion window keeps a regression from hanging the runner.
  const release = setTimeout(() => execFileSync("bash", ["-c", 'exec 3<>"$1"', "_", pipe]), 2_000);
  try {
    const result = await Promise.race([candidateEntriesFromSeed(root, ["pipe", "a.txt"]), new Promise((resolve) => setTimeout(() => resolve("blocked"), 1_000))]);
    expect(result).toEqual([{ path: "a.txt", kind: "path", size: 1 }]);
  } finally { clearTimeout(release); }
});
