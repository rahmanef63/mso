import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Exercise the real preflight, gate, archive and browser prerequisite. Replace the
// expensive leaf commands with a journal outside the synthetic Git repository.
function setup() {
  const root = mkdtempSync(join(tmpdir(), "mso-full-gate-"));
  roots.push(root);
  const cwd = join(root, "repo");
  const journal = join(root, "events");
  const receipt = join(cwd, ".git/mso-gate-verified");
  const live = join(cwd, "frontend/svelte/build");
  const write = (name: string, contents: string) => writeFileSync(join(cwd, name), contents);
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  for (const dir of ["scripts", "frontend/svelte/build", "node_modules/@playwright/test"]) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  git("init", "-q", "-b", "fixture");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("commit", "-qm", "initial", "--allow-empty");
  for (const file of ["pr-preflight.sh", "gates.sh", "verify-build.sh", "ensure-playwright-browser.mjs"]) {
    copyFileSync(join("scripts", file), join(cwd, "scripts", file));
  }
  write(".gitignore", "node_modules/\nfrontend/svelte/build/\n.env.local\n");
  write(".env.local", "# private fixture\n");
  write("frontend/svelte/build/keep", "serving");
  write("frontend/svelte/package.json", "{}");
  write("node_modules/@playwright/test/package.json", '{"type":"module","exports":"./index.mjs"}');
  write("node_modules/@playwright/test/index.mjs", 'export const chromium = { executablePath: () => "/bin/sh" };');
  const pkg = JSON.parse(readFileSync("package.json", "utf8")).scripts;
  write("package.json", JSON.stringify({ name: "fixture", scripts: {
    "verify:core": pkg["verify:core"], verify: pkg.verify,
    "audit:strict": pkg["audit:strict"], "svelte:audit:strict": pkg["svelte:audit:strict"],
    ...Object.fromEntries(["typecheck", "lint", "coverage", "check", "audit", "svelte:install",
      "svelte:check", "svelte:build", "bundle:check", "svelte:e2e"].map(name => [name, "node scripts/leaf.mjs " + name])),
  }}));
  for (const file of ["check-bun-version", "gen-changelog", "audit"]) {
    write("scripts/" + file + ".mjs", 'import "./leaf.mjs";');
  }
  write("scripts/leaf.mjs", `
    import fs from "node:fs";
    import { execFileSync } from "node:child_process";
    const args = process.argv.slice(2);
    const step = process.argv[1].endsWith("/leaf.mjs") ? args[0] : process.argv[1].split("/").pop() + " " + args.join(" ");
    fs.appendFileSync(process.env.JOURNAL, JSON.stringify([step.trim(), process.cwd()]) + "\\n");
    const fail = process.env.FAULT;
    if (step === fail) throw Error("synthetic failure");
    if (step === "check") {
      if (fail === "dirty") fs.writeFileSync("changed", "dirty");
      if (fail === "moved") execFileSync("git", ["commit", "-qm", "moved", "--allow-empty"]);
    }
    if (step === "svelte:build") {
      if (fs.existsSync(".env.local") || fs.existsSync(".git")) throw Error("unisolated build");
      const sha = fail === "stale" ? "stale" : process.env.MSO_BUILD_SHA.slice(0, 12);
      fs.mkdirSync("frontend/svelte/build", {recursive: true});
      fs.writeFileSync("frontend/svelte/build/build-meta.json", JSON.stringify({sha, buildSha: sha}));
    }
    if (step === "bundle:check" && process.env.MSO_BUNDLE_BUILD_IS_CURRENT !== "1") throw Error("stale budget");
    if (step === "svelte:e2e" && process.env.MSO_EXPORT_SVELTE_DIR) throw Error("export leaked");
  `.trim() + "\n");
  git("add", ".");
  git("commit", "-qm", "fixture");
  const run = (fault = "") => spawnSync("bash", ["scripts/pr-preflight.sh", "--local"], {
    cwd, encoding: "utf8", timeout: 15_000,
    env: { ...process.env, CI: "false", MSO_GATE_NO_CACHE: "0", MSO_VERIFY_FULL: "1", JOURNAL: journal,
      FAULT: fault, MSO_VERIFY_E2E_FILTER: "none", MSO_EXPORT_SVELTE_DIR: live, MSO_BUILD_SHA: "deadbeef" },
  });
  return { cwd, git, run, receipt, live, journal };
}

describe("committed full preflight", () => {
  it("runs all Svelte leaves once, enforces strict audits and binds reuse to the verified commit", () => {
    const { cwd, git, run, receipt, live, journal } = setup();
    const result = run();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).toContain("PASS: selected local preflight");
    const events: string[][] = readFileSync(journal, "utf8").trim().split("\n").map(line => JSON.parse(line));
    expect(events.map(([step]) => step)).toEqual([
      "gen-changelog.mjs --check", "check-bun-version.mjs", "typecheck", "lint", "coverage", "check", "audit",
      "gen-changelog.mjs --check", "audit.mjs --strict", "audit.mjs --dir=frontend/svelte --strict",
      "svelte:install", "svelte:check", "svelte:build", "bundle:check", "svelte:e2e", "audit.mjs --strict",
    ]);
    const dirs = new Set(events.slice(-6, -1).map(([, dir]) => dir));
    expect(dirs.size).toBe(1);
    expect(dirs.has(cwd)).toBe(false);
    expect(readFileSync(join(live, "keep"), "utf8")).toBe("serving");
    expect(readFileSync(join(cwd, ".env.local"), "utf8")).toBe("# private fixture\n");
    expect(git("status", "--porcelain")).toBe("");
    expect(readFileSync(receipt, "utf8").split(":")[0]).toBe(git("rev-parse", "HEAD"));
    expect(run().stdout).toContain("reused verified full-gate receipt");
    git("commit", "-qm", "changed", "--allow-empty");
    expect(run("coverage").status).toBe(1);
  }, 20_000);

  it.each([
    ["audit.mjs --dir=frontend/svelte --strict", "Svelte audit:"],
    ["stale", "stale Svelte build metadata"],
    ["svelte:e2e", "verification failed during Svelte 5 browser E2E"],
    ["dirty", "requires a clean tree"],
    ["moved", "HEAD changed during verification"],
  ])("fails closed for %s without issuing a receipt", (fault, message) => {
    const { run, receipt } = setup();
    const result = run(fault);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain(message);
    expect(result.stdout).not.toContain("PASS: selected local preflight");
    expect(existsSync(receipt)).toBe(false);
  }, 20_000);
});
