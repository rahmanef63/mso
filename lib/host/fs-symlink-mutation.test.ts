import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  promises as fs,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { move, remove } from "./fs";

let base = "";
let writeRoot = "";
let outside = "";

beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mso-fs-symlink-")));
  writeRoot = path.join(base, "write");
  outside = path.join(base, "outside");
  mkdirSync(writeRoot, { recursive: true });
  mkdirSync(outside, { recursive: true });
  vi.stubEnv("OS_FS_READ_ROOTS", writeRoot);
  vi.stubEnv("OS_FS_WRITE_ROOTS", writeRoot);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

describe("remove and move operate on symlink entries, never symlink targets", () => {
  it("remove on a symlink to an inside directory unlinks only the symlink (even with trailing slash)", async () => {
    const targetDir = path.join(writeRoot, "important-dir");
    const targetFile = path.join(targetDir, "keep.txt");
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(targetFile, "precious");
    const link = path.join(writeRoot, "dir-link");
    symlinkSync(targetDir, link, "dir");

    await remove(`${link}/`);

    expect(existsSync(link)).toBe(false);
    expect(existsSync(targetDir)).toBe(true);
    expect(readFileSync(targetFile, "utf8")).toBe("precious");
  });

  it("remove on a symlink to an outside directory unlinks only the symlink", async () => {
    const outsideFile = path.join(outside, "secret.txt");
    writeFileSync(outsideFile, "do-not-delete");
    const link = path.join(writeRoot, "escape-link");
    symlinkSync(outside, link, "dir");

    await remove(link);

    expect(existsSync(link)).toBe(false);
    expect(readFileSync(outsideFile, "utf8")).toBe("do-not-delete");
  });

  it("remove unlinks a dangling symlink cleanly", async () => {
    const link = path.join(writeRoot, "dangling");
    symlinkSync(path.join(writeRoot, "does-not-exist"), link);

    await remove(link);
    expect(() => lstatSync(link)).toThrow();
  });

  it("move on a symlink to an inside directory renames only the symlink", async () => {
    const targetDir = path.join(writeRoot, "real-dir");
    const targetFile = path.join(targetDir, "data.txt");
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(targetFile, "intact");
    const link = path.join(writeRoot, "src-link");
    const moved = path.join(writeRoot, "dst-link");
    symlinkSync(targetDir, link, "dir");

    await move(link, moved);

    expect(() => lstatSync(link)).toThrow();
    expect(lstatSync(moved).isSymbolicLink()).toBe(true);
    expect(readlinkSync(moved)).toBe(targetDir);
    expect(existsSync(targetDir)).toBe(true);
    expect(readFileSync(targetFile, "utf8")).toBe("intact");
  });

  it("move on a symlink to an outside directory renames only the symlink without touching target", async () => {
    const outsideFile = path.join(outside, "outside.txt");
    writeFileSync(outsideFile, "untouched");
    const link = path.join(writeRoot, "out-link");
    const moved = path.join(writeRoot, "out-link-moved");
    symlinkSync(outside, link, "dir");

    await move(link, moved);

    expect(() => lstatSync(link)).toThrow();
    expect(lstatSync(moved).isSymbolicLink()).toBe(true);
    expect(readFileSync(outsideFile, "utf8")).toBe("untouched");
  });

  it("move on a symlink across EXDEV copies the link and unlinks the source link", async () => {
    const targetFile = path.join(writeRoot, "real.txt");
    writeFileSync(targetFile, "payload");
    const link = path.join(writeRoot, "xdev-link");
    const moved = path.join(writeRoot, "xdev-moved");
    symlinkSync(targetFile, link);

    const spy = vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("EXDEV"), { code: "EXDEV" }));
    try {
      await move(link, moved);
    } finally {
      spy.mockRestore();
    }

    expect(() => lstatSync(link)).toThrow();
    expect(lstatSync(moved).isSymbolicLink()).toBe(true);
    expect(readFileSync(targetFile, "utf8")).toBe("payload");
  });

  it("rejects remove and move through a symlinked parent directory escaping write roots", async () => {
    const outsideFile = path.join(outside, "victim.txt");
    writeFileSync(outsideFile, "safe");
    const dirLink = path.join(writeRoot, "parent-link");
    symlinkSync(outside, dirLink, "dir");

    await expect(remove(path.join(dirLink, "victim.txt"))).rejects.toThrow(/outside writable roots/i);
    await expect(move(path.join(dirLink, "victim.txt"), path.join(writeRoot, "stolen.txt"))).rejects.toThrow(
      /outside writable roots/i,
    );
    expect(readFileSync(outsideFile, "utf8")).toBe("safe");
  });
});
