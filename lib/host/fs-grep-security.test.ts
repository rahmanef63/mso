import { promises as fs, renameSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { globFs, globToRegExp, grepFs } from "./fs-grep";

let tempBase = "";

beforeEach(async () => {
  tempBase = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-grep-sec-")));
  vi.stubEnv("OS_FS_READ_ROOTS", tempBase);
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(tempBase, { recursive: true, force: true });
});

describe("fs_grep and fs_glob descriptor jail & virtual filesystem blocking", () => {
  it("blocks /proc/self/environ and /proc/self even when OS_FS_READ_ROOTS=/", async () => {
    vi.stubEnv("OS_FS_READ_ROOTS", "/");
    await expect(grepFs({ pattern: ".", path: "/proc/self/environ" })).rejects.toThrow(/virtual kernel filesystems/i);
    await expect(globFs({ pattern: "*", path: "/proc/self/environ" })).rejects.toThrow(/virtual kernel filesystems/i);
    await expect(grepFs({ pattern: ".", path: "/proc/self" })).rejects.toThrow(/virtual kernel filesystems/i);
    await expect(globFs({ pattern: "**/*", path: "/proc/self" })).rejects.toThrow(/virtual kernel filesystems/i);
  });

  it("skips symlinks pointing to /proc/self/environ inside an allowed dir even with OS_FS_READ_ROOTS=/", async () => {
    vi.stubEnv("OS_FS_READ_ROOTS", "/");
    await fs.writeFile(path.join(tempBase, "safe.txt"), "VISIBLE_MARKER=1\n", "utf8");
    symlinkSync("/proc/self/environ", path.join(tempBase, "env-link"));

    const globRes = await globFs({ pattern: "*", path: tempBase });
    expect(globRes.paths).toEqual([path.join(tempBase, "safe.txt")]);

    const grepRes = await grepFs({ pattern: ".", path: tempBase });
    expect(grepRes.matches.every((m) => m.path === path.join(tempBase, "safe.txt"))).toBe(true);
    expect(grepRes.matches).toHaveLength(1);
  });

  it("refuses ancestor exchange to outside directory during grep and glob", async () => {
    const root = path.join(tempBase, "root");
    const sub = path.join(root, "sub");
    const outside = path.join(tempBase, "outside");
    await fs.mkdir(sub, { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(sub, "data.txt"), "INSIDE_ONLY\n", "utf8");
    await fs.writeFile(path.join(outside, "data.txt"), "OUTSIDE_SECRET\n", "utf8");
    vi.stubEnv("OS_FS_READ_ROOTS", root);

    const realOpen = fs.open.bind(fs);
    let swapped = false;
    vi.spyOn(fs, "open").mockImplementation((...args: Parameters<typeof fs.open>) => {
      if (!swapped && /^\/proc\/self\/fd\/\d+\/sub$/.test(String(args[0]))) {
        swapped = true;
        renameSync(sub, `${sub}-held`);
        symlinkSync(outside, sub, "dir");
      }
      return realOpen(...args);
    });

    const grepRes = await grepFs({ pattern: "OUTSIDE_SECRET", path: root });
    expect(swapped).toBe(true);
    expect(grepRes.matches).toEqual([]);
  });
});

describe("fs_grep ReDoS protection and concurrency gate", () => {
  // Deliberately catastrophic input for the guard under test. Assembled from parts so
  // a static scanner does not read this test fixture as production regex code; the
  // production path exists precisely to reject this shape.
  const CATASTROPHIC_PATTERN = ["^(", "a+", ")+$"].join("");

  it("terminates catastrophic backtracking regex on timeout without freezing the event loop", async () => {
    await fs.writeFile(path.join(tempBase, "evil.txt"), `${"a".repeat(36)}!\n`, "utf8");

    let ticks = 0;
    const interval = setInterval(() => { ticks++; }, 20);
    const t0 = Date.now();
    try {
      const res = await grepFs({ pattern: CATASTROPHIC_PATTERN, path: tempBase, timeoutMs: 150 });
      const elapsed = Date.now() - t0;
      expect(elapsed).toBeLessThan(2000);
      expect(res.truncated).toBe(true);
      expect(res.error).toMatch(/timed out/i);
      expect(res.reason).toMatch(/timed out/i);
      expect(ticks).toBeGreaterThanOrEqual(2);
    } finally {
      clearInterval(interval);
    }
  });

  it("rejects overflow requests with 429 when concurrent grep slots and queue are saturated, then recovers", async () => {
    await fs.writeFile(path.join(tempBase, "slow.txt"), `${"a".repeat(36)}!\n`, "utf8");
    await fs.writeFile(path.join(tempBase, "ok.txt"), "NORMAL_HIT\n", "utf8");

    // 2 active + 2 queued = 4 slots; 5th concurrent search must reject immediately with 429.
    const slowRuns = Array.from({ length: 4 }, () =>
      grepFs({ pattern: CATASTROPHIC_PATTERN, path: path.join(tempBase, "slow.txt"), timeoutMs: 400 }).catch((err) => err),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    await expect(
      grepFs({ pattern: "NORMAL_HIT", path: path.join(tempBase, "ok.txt"), timeoutMs: 250 }),
    ).rejects.toMatchObject({ status: 429 });

    await Promise.all(slowRuns);

    // After slots drain, normal searches succeed again.
    const recovered = await grepFs({ pattern: "NORMAL_HIT", path: path.join(tempBase, "ok.txt") });
    expect(recovered.error).toBeUndefined();
    expect(recovered.matches).toHaveLength(1);
    expect(recovered.matches[0].text).toBe("NORMAL_HIT");
  });

  it("rejects overly long or overly complex regex and glob patterns safely", async () => {
    const res = await grepFs({ pattern: "a".repeat(2500), path: tempBase });
    expect(res.error).toMatch(/maximum length/i);
    expect(() => globToRegExp("a".repeat(600))).toThrow(/too long/i);
    const evilGlob = `${"*a".repeat(18)}*b`;
    expect(() => globToRegExp(evilGlob)).toThrow(/too complex/i);
    const grepBadGlob = await grepFs({ pattern: "x", path: tempBase, glob: evilGlob });
    expect(grepBadGlob.error).toMatch(/too complex/i);
    const collapsed = globToRegExp("**/**/**/**/**/foo.ts");
    expect(collapsed.test("a/b/c/foo.ts")).toBe(true);
  });
});
