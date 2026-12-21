import path from "path";
import os from "os";
import { chmodSync, mkdirSync, mkdtempSync, promises as fsp, readdirSync, realpathSync, rmSync, truncateSync, writeFileSync } from "fs";
import type { Readable } from "stream";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appSecretExcludes, assertSafeName, zipStream } from "./fs-zip";
import { becomeUnprivileged, giveToUnprivileged } from "@/scripts/test-support/unprivileged";

describe("assertSafeName", () => {
  it("accepts a plain basename", () => {
    expect(() => assertSafeName("report.pdf")).not.toThrow();
    expect(() => assertSafeName(".hidden")).not.toThrow();
    expect(() => assertSafeName("a folder")).not.toThrow();
  });

  it("rejects traversal, separators and NUL", () => {
    for (const bad of ["", ".", "..", "../etc/passwd", "a/b", "a\\b", "x\0y", "/abs"])
      expect(() => assertSafeName(bad)).toThrow();
  });
});

describe("appSecretExcludes", () => {
  // appDir() = realpath(cwd) = the repo root during the test run.
  const appDir = realpathSync(process.cwd());
  const appName = path.basename(appDir);

  it("strips the app's .env* when a PARENT is the archive base", () => {
    // The exploit: zip ~/projects (parent) with mso nested inside.
    expect(appSecretExcludes(path.dirname(appDir))).toEqual([
      `${appName}/.env`,
      `${appName}/.env.*`,
    ]);
  });

  it("no-ops when base is the app dir itself or unrelated to it", () => {
    expect(appSecretExcludes(appDir)).toEqual([]);
    expect(appSecretExcludes("/some/unrelated/dir")).toEqual([]);
  });
});

// Real `zip` runs here. These three are the behaviours a piped/rewritten zip path
// silently regressed before: a partial archive being thrown away, an exclude that
// misses the archive root, and the tmpdir surviving the request.
// Sequential on purpose. fs-zip.ts serialises whole-process archive generation through
// `globalThis.__msoZipActive`, which is the right production behaviour — two concurrent
// `zip` children would fight over the same output — but it means two tests in this file
// cannot run at once. Under `vitest run --coverage` the worker pool is wider, and without
// this the second test sees the first one's lock and fails with "Another archive is
// already being generated". The lock is correct; the test ordering was not.
describe("zipStream against the real zip binary", () => {
  let base = "";
  const read = async (s: Readable): Promise<Buffer> => {
    const chunks: Buffer[] = [];
    for await (const c of s) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  };
  // Entry names, straight out of the central directory — no unzip shell-out.
  const entries = (zip: Buffer): string[] => {
    const out: string[] = [];
    for (let i = 0; i + 46 <= zip.length; i++) {
      if (zip.readUInt32LE(i) !== 0x02014b50) continue;
      const n = zip.readUInt16LE(i + 28);
      out.push(zip.subarray(i + 46, i + 46 + n).toString("utf8"));
    }
    return out;
  };

  beforeAll(() => {
    base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mso-zip-")));
    process.env.OS_FS_READ_ROOTS = base;
    mkdirSync(path.join(base, "node_modules"), { recursive: true });
    mkdirSync(path.join(base, "proj", "node_modules"), { recursive: true });
    writeFileSync(path.join(base, "node_modules", "root-dep.txt"), "root\n");
    writeFileSync(path.join(base, "proj", "node_modules", "nested-dep.txt"), "nested\n");
    writeFileSync(path.join(base, "proj", "src.txt"), "keep\n");
    writeFileSync(path.join(base, "keep.txt"), "keep\n");
  });
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  it("excludes a heavy dir at the archive ROOT, not just below it", async () => {
    const names = entries(await read(await zipStream(base, ["node_modules", "proj", "keep.txt"], ["node_modules"])));
    // `*/name/*` alone cannot match at the root — this is the case that leaked.
    expect(names.some((n) => n.startsWith("node_modules/"))).toBe(false);
    expect(names.some((n) => n.includes("proj/node_modules/"))).toBe(false);
    expect(names).toContain("keep.txt");
    expect(names).toContain("proj/src.txt");
  });
  it("releases admission when temporary directory creation fails", async () => {
    const temporary = vi.spyOn(fsp, "mkdtemp").mockRejectedValueOnce(new Error("disk unavailable"));
    try {
      await expect(zipStream(base, ["keep.txt"])).rejects.toThrow(/disk unavailable/);
      expect(entries(await read(await zipStream(base, ["keep.txt"])))).toContain("keep.txt");
    } finally { temporary.mockRestore(); }
  });
  it("reserves disk space for both the private snapshot and generated archive", async () => {
    const capacity = vi.spyOn(fsp, "statfs").mockResolvedValueOnce({bavail: 64 * 1024 * 1024 + 6, bsize: 1} as never);
    try {await expect(zipStream(base, ["keep.txt"])).rejects.toThrow(/temporary disk space/);}
    finally {capacity.mockRestore();}
  });

  it("force-strips nested loose private keys from recursive archives", async () => {
    const dir = path.join(base, "secrets-fixture");
    mkdirSync(path.join(dir, "nested"), { recursive: true });
    writeFileSync(path.join(dir, "nested", "id_rsa"), "dummy-private-key\n");
    writeFileSync(path.join(dir, "nested", "deploy.pem"), "dummy-pem\n");
    writeFileSync(path.join(dir, "nested", "id_rsa.pub"), "public-key\n");
    writeFileSync(path.join(dir, "nested", "readme.txt"), "keep\n");
    const names = entries(await read(await zipStream(base, ["secrets-fixture"])));
    expect(names).not.toContain("secrets-fixture/nested/id_rsa");
    expect(names).not.toContain("secrets-fixture/nested/deploy.pem");
    expect(names).toContain("secrets-fixture/nested/id_rsa.pub");
    expect(names).toContain("secrets-fixture/nested/readme.txt");
  });

  it("returns the archive when one file is unreadable (zip exit 18)", async () => {
    const dir = path.join(base, "partial");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "readable.txt"), "fine\n");
    writeFileSync(path.join(dir, "locked.txt"), "nope\n");
    chmodSync(path.join(dir, "locked.txt"), 0o000);
    giveToUnprivileged(base); // Mode 000 does not stop root, so a root-started suite drops to `nobody`.
    const restoreIdentity = becomeUnprivileged();
    try {
      const names = entries(await read(await zipStream(dir, ["readable.txt", "locked.txt"])));
      expect(names).toContain("readable.txt"); // the whole point: not an empty error
      expect(names).not.toContain("locked.txt");
    } finally {
      restoreIdentity();
      chmodSync(path.join(dir, "locked.txt"), 0o644);
    }
  });

  it("says so plainly when everything was excluded (zip exit 12)", async () => {
    await expect(zipStream(base, ["proj"], ["proj"])).rejects.toThrow(/nothing to archive/i);
  });

  // The unlink happens before zipStream resolves, so this holds even for a stream
  // nobody ever reads — the abandoned-request case that used to strand a tmpdir.
  it("leaves no temp directory behind, drained or not", async () => {
    // Scoped to directories that appear during this test. `os.tmpdir()` is shared with
    // every other vitest worker, so a global count of `os-zip-*` sees a sibling file's temp
    // dirs appear and vanish concurrently — that is why this failed under
    // `vitest run --coverage` (wider pool) while passing in isolation. Each phase only
    // asserts on dirs that were not present when that phase began.
    const listing = () => new Set(readdirSync(os.tmpdir()).filter((n) => n.startsWith("os-zip-")));
    const phase = async (label: string, run: () => Promise<void>) => {
      const before = listing();
      await run();
      const appeared = [...listing()].filter((n) => !before.has(n));
      expect(appeared, `${label}: temp dirs leaked`).toHaveLength(0);
    };

    let abandoned: Awaited<ReturnType<typeof zipStream>> | undefined;
    await phase("abandoned stream", async () => {
      abandoned = await zipStream(base, ["keep.txt"]);
    });
    await expect(zipStream(base, ["keep.txt"])).rejects.toThrow(/already/);
    abandoned!.destroy();
    await once(abandoned!, "close");

    await phase("drained stream", async () => {
      const drained = await read(await zipStream(base, ["keep.txt"]));
      expect(entries(drained)).toContain("keep.txt"); // unlinked bytes still readable
    });
  });
});

describe("zip resource ceilings", () => {
  it("rejects an oversized selection during preflight without staging it", async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mso-zip-budget-")));
    process.env.OS_FS_READ_ROOTS = root;
    const huge = path.join(root, "huge.bin");
    writeFileSync(huge, "");
    truncateSync(huge, 513 * 1024 * 1024);
    try {
      await expect(zipStream(root, ["huge.bin"])).rejects.toThrow(/512 MiB input limit/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
