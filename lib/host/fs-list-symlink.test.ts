import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listDir } from "./fs-enumeration";

let base = "", root = "";
beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-list-link-")));
  root = path.join(base, "root");
  await fs.mkdir(path.join(root, "folder"), { recursive: true }); await fs.mkdir(path.join(base, "outside"));
  await fs.writeFile(path.join(root, "GUIDE.md"), "guide");
  for (const [link, target] of [["AGENTS.md", "GUIDE.md"], ["shortcut", "folder"], ["broken", "missing"], ["escape", "../outside"]]) await fs.symlink(target, path.join(root, link));
  vi.stubEnv("OS_FS_READ_ROOTS", root);
});
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(base, { recursive: true, force: true }); });

it("lists a link by what it opens, and reveals nothing about a target outside the roots", async () => {
  const { entries } = await listDir(root);
  expect(Object.fromEntries(entries.map((entry) => [entry.name, entry.kind]))).toEqual({
    "AGENTS.md": "file", shortcut: "dir", folder: "dir", "GUIDE.md": "file", broken: "dir", escape: "dir",
  });
});
