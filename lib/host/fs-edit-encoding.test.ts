import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { editFileGuarded } from "./fs-edit";

let root = "";
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-fs-enc-")));
  vi.stubEnv("OS_FS_READ_ROOTS", root); vi.stubEnv("OS_FS_WRITE_ROOTS", root);
});
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

describe("editing never rewrites bytes it could not decode", () => {
  it.each([false, true])("refuses a non-UTF-8 file and leaves it intact (dryRun=%s)", async (dryRun) => {
    const file = path.join(root, "latin1.txt"), bytes = Buffer.from("name=old\ncity=M\xfcnchen\n", "latin1");
    await fs.writeFile(file, bytes);
    await expect(editFileGuarded({ path: file, oldString: "old", newString: "new", dryRun })).rejects.toThrow(/not valid UTF-8/);
    expect((await fs.readFile(file)).equals(bytes)).toBe(true);
  });
  it("still edits UTF-8 with a byte order mark and replacement characters", async () => {
    const file = path.join(root, "utf8.txt");
    await fs.writeFile(file, "\uFEFFname=old \uFFFD M\u00fcnchen\r\n");
    await editFileGuarded({ path: file, oldString: "old", newString: "new" });
    expect(await fs.readFile(file, "utf8")).toBe("\uFEFFname=new \uFFFD M\u00fcnchen\r\n");
  });
});
