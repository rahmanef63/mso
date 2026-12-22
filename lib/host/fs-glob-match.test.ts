import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { globFs, globMatcher, globToRegExp, grepFs } from "./fs-grep";

describe("glob matching", () => {
  const candidates = ["", "a", "a.ts", "b.tsx", "xfoo", "foo", "a/foo", "a/b/foo", "a/xfoo", "src/a.ts", "src/x/y/a.ts", "[a", "a-b", "Z.ts", "a/", "/a", "foo/bar"];
  it.each(["*", "*.ts", "**", "**/*.ts", "**/foo", "src/**", "src/**/*.ts", "src/**/x/**/*.ts", "?.ts", "[a-c].ts*", "[!a]*", "[a", "a**", "**foo", "*/*", "./a.ts", "a/**/foo", "**/b/**", ""])(
    "agrees with the documented expression for %s", (pattern) => {
      const matches = globMatcher(pattern), regex = globToRegExp(pattern);
      for (const candidate of candidates) expect(matches(candidate), candidate).toBe(regex.test(candidate));
    });
  it("stays fast on a name that makes a backtracking expression explode", () => {
    const matches = globMatcher("*a".repeat(15) + "*b"), started = performance.now();
    expect(matches("a".repeat(250))).toBe(false);
    expect(matches("a".repeat(250) + "b")).toBe(true);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("tree walk limits", () => {
  let root = "";
  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-glob-")));
    vi.stubEnv("OS_FS_READ_ROOTS", root);
    await fs.mkdir(path.join(root, "a", "b"), { recursive: true });
    await fs.writeFile(path.join(root, "a", "b", "file.txt"), "needle");
  });
  afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

  it("reports an expired walk as truncated instead of scanning without end", async () => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => (now += 6_000));
    expect(await globFs({ pattern: "**/*.none", path: root })).toMatchObject({ paths: [], truncated: true, reason: expect.stringMatching(/time limit/) });
    expect(await grepFs({ pattern: "needle", path: root })).toMatchObject({ matches: [], truncated: true });
  });
  it("rejects an invalid file filter instead of searching everything", async () => {
    expect(await grepFs({ pattern: "needle", path: root, glob: "[z-a].txt" })).toMatchObject({ error: expect.stringMatching(/glob/), matches: [] });
  });
});
