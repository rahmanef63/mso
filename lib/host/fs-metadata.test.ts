import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copy, move, writeFile } from "./fs";
import { streamFileInto, uploadInto } from "./fs-upload";
import { uploadOneGuarded } from "./fs-upload-guarded";
import { sha256Text } from "./hash";

let root = "", umask = 0;
const mode = async (file: string) => (await fs.stat(file)).mode & 0o7777;
async function seed(name: string, bits: number, content = "old") {
  const file = path.join(root, name);
  await fs.writeFile(file, content);
  await fs.chmod(file, bits);
  return file;
}

beforeEach(async () => {
  umask = process.umask(0o077);
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-fs-mode-")));
  vi.stubEnv("OS_FS_READ_ROOTS", root); vi.stubEnv("OS_FS_WRITE_ROOTS", root);
});
afterEach(async () => {
  process.umask(umask); vi.restoreAllMocks(); vi.unstubAllEnvs();
  await fs.rm(root, { recursive: true, force: true });
});

describe("replacing a file keeps the permissions its owner chose", () => {
  it.each([0o755, 0o644, 0o640, 0o600])("editing keeps mode %o", async (bits) => {
    const file = await seed("target", bits);
    await writeFile(file, "new");
    expect(await fs.readFile(file, "utf8")).toBe("new");
    expect(await mode(file)).toBe(bits);
  });
  it("still creates new files private and never copies set-id bits onto new content", async () => {
    await writeFile(path.join(root, "fresh"), "x");
    expect(await mode(path.join(root, "fresh"))).toBe(0o600);
    const suid = await seed("suid", 0o4755);
    await writeFile(suid, "new");
    expect(await mode(suid)).toBe(0o755);
  });
  it("does not take permissions from a symlink target", async () => {
    await seed("other", 0o755);
    const link = path.join(root, "link");
    await fs.symlink(path.join(root, "other"), link);
    await writeFile(link, "own");
    expect(await mode(link)).toBe(0o600);
  });
  it.each([0o600, 0o755])("uploads over an existing file keep mode %o", async (bits) => {
    async function* body() { yield Buffer.from("streamed"); }
    const streamed = await seed("streamed", bits), batch = await seed("batch", bits), guarded = await seed("guarded", bits);
    expect(await streamFileInto(root, "streamed", body())).toBe("ok");
    await uploadInto(root, [{ relPath: "batch", data: Buffer.from("batch") }]);
    await uploadOneGuarded({ dest: root, filename: "guarded", data: Buffer.from("new"), conflict: "replace", expectedSha256: sha256Text("old") });
    for (const file of [streamed, batch, guarded]) expect(await mode(file)).toBe(bits);
  });
  it("uploads create new files readable as before", async () => {
    await uploadInto(root, [{ relPath: "new.txt", data: Buffer.from("x") }]);
    expect(await mode(path.join(root, "new.txt"))).toBe(0o644);
  });
});

describe("copy and cross-device move are independent of the service umask", () => {
  it("keeps file and directory permissions", async () => {
    await fs.mkdir(path.join(root, "src"), { mode: 0o700 }); await fs.chmod(path.join(root, "src"), 0o755);
    await seed("src/run.sh", 0o755);
    await copy(path.join(root, "src"), path.join(root, "copied"));
    vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("xdev"), { code: "EXDEV" }));
    await move(path.join(root, "src"), path.join(root, "moved"));
    for (const dir of ["copied", "moved"]) {
      expect(await mode(path.join(root, dir))).toBe(0o755);
      expect(await mode(path.join(root, dir, "run.sh"))).toBe(0o755);
    }
  });
});
