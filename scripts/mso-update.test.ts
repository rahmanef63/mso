import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  SCRIPT,
  cleanupUpdateFixtures,
  cleanupUpdateTemplate,
  ensureUpdateTemplate,
  git,
  receipts,
  runAsync,
  updateFixture as fixture,
} from "./mso-update-test-fixture";

beforeAll(() => { ensureUpdateTemplate(); });
afterAll(() => { cleanupUpdateTemplate(); });
afterEach(() => { cleanupUpdateFixtures(); });

describe("mso update without a running web API", () => {
  it("reports the incoming CLI version directly from origin/main", () => {
    const f = fixture(); const out = execFileSync(SCRIPT, ["status"], { env: f.env, encoding: "utf8" });
    expect(out).toContain("update available: mso CLI 1.3.0 -> 1.4.0 (1 commit)");
    expect(out).toContain("run: mso update"); expect(git(f.repo, "rev-parse", "HEAD")).toBe(f.old);
  });

  it("updates, verifies and builds offline when no mso.service is active", () => {
    const f = fixture(); const out = execFileSync(SCRIPT, [], { env: f.env, encoding: "utf8" });
    expect(out).toContain("No system service was active; run: mso web");
    expect(git(f.repo, "rev-parse", "HEAD")).toBe(f.newer);
    const calls = fs.readFileSync(f.capture, "utf8"); expect(calls).toContain("bun install --frozen-lockfile");
    expect(calls).toContain("bun run svelte:build");
    expect(calls).toContain("gateway runtime-stop");
    expect(calls).toContain("gateway local-start");
    const status = execFileSync(SCRIPT, ["status"], { env: f.env, encoding: "utf8" });
    expect(status).toContain("is up to date");
    expect(status).not.toContain("deployment verification/restart is pending");
  });

  it("refuses an offline build before dependency or Svelte build mutation when the selected origin is unowned", () => {
    const f = fixture();
    fs.rmSync(path.join(f.home, ".mso/private/gateway"), { recursive: true, force: true });
    const out = spawnSync(SCRIPT, [], { env: { ...f.env, MSO_TEST_UNOWNED_RUNTIME: "1" }, encoding: "utf8" });
    expect(out.status).not.toBe(0);
    expect(out.stderr).toContain("selected loopback runtime is active but not safely update-owned");
    const calls = fs.existsSync(f.capture) ? fs.readFileSync(f.capture, "utf8") : "";
    expect(calls).toContain("runtime-assert-update-safe");
    expect(calls).not.toContain("bun install");
    expect(calls).not.toContain("bun run svelte:build");
  });

  it("does not launch a redundant service rebuild when source and runtime already match", () => {
    const f = fixture({ activeService: "same", serviceBuild: "newer" });
    git(f.repo, "reset", "--hard", "-q", f.newer);
    const out = execFileSync(SCRIPT, [], { env: f.env, encoding: "utf8" });
    expect(out).toContain("is already up to date");
    expect(out).toContain("no rebuild needed");
    expect(fs.existsSync(f.capture)).toBe(false);
  });

  it("refuses update handoff when the active mso.service belongs to another checkout", () => {
    const f = fixture({ activeService: "other" });
    const out = require("node:child_process").spawnSync(SCRIPT, [], { env: f.env, encoding: "utf8" });
    expect(out.status).not.toBe(0);
    expect(out.stderr).toContain("active mso.service belongs to");
    expect(out.stderr).toContain("not this checkout");
    expect(fs.existsSync(f.capture)).toBe(false);
  });

  it("retries an incomplete offline deployment even after HEAD already reached origin/main", () => {
    const f = fixture({ failInstallOnce: true });
    const first = require("node:child_process").spawnSync(SCRIPT, [], { env: f.env, encoding: "utf8" });
    expect(first.status).not.toBe(0);
    expect(first.stderr).toContain("dependency install failed");
    expect(git(f.repo, "rev-parse", "HEAD")).toBe(f.newer);

    const second = execFileSync(SCRIPT, [], { env: f.env, encoding: "utf8" });
    expect(second).toContain("No system service was active");
    const calls = fs.readFileSync(f.capture, "utf8");
    expect(calls.match(/bun install/g)?.length).toBe(2);
    expect(calls).toContain("gateway local-start");
    const rs = receipts(path.join(f.root, "update-state"));
    expect(rs).toHaveLength(1);
    expect(rs[0].root).toBe(fs.realpathSync(f.repo));
    expect(rs[0].sha).toBe(f.newer);
  });

  it("scopes deployment receipts to the canonical checkout, even at the same commit", () => {
    const f = fixture();
    execFileSync(SCRIPT, [], { env: f.env, encoding: "utf8" });
    const repoB = path.join(f.root, "repo-b");
    execFileSync("git", ["clone", "-q", "--branch", "main", f.remote, repoB]);
    const envB = { ...f.env, MSO_UPDATE_ROOT: repoB };
    const before = fs.readFileSync(f.capture, "utf8");
    const out = execFileSync(SCRIPT, [], { env: envB, encoding: "utf8" });
    expect(out).toContain("No system service was active");
    const after = fs.readFileSync(f.capture, "utf8");
    expect((after.match(/bun install/g) ?? []).length).toBe((before.match(/bun install/g) ?? []).length + 1);
    const rs = receipts(path.join(f.root, "update-state"));
    expect(rs).toHaveLength(2);
    expect(new Set(rs.map((r) => r.root))).toEqual(new Set([fs.realpathSync(f.repo), fs.realpathSync(repoB)]));
    expect(rs.every((r) => r.sha === f.newer)).toBe(true);
  });

  it("serializes the complete offline update so a concurrent caller cannot rebuild under a restored runtime", async () => {
    const f = fixture({ installGate: true });
    const first = runAsync(f.env);
    for (let i = 0; i < 100; i++) {
      if (fs.existsSync(f.capture) && fs.readFileSync(f.capture, "utf8").includes("bun install")) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const second = runAsync(f.env);
    await new Promise((r) => setTimeout(r, 100));
    f.releaseInstall();
    const [a, b] = await Promise.all([first, second]);
    expect(a.code).toBe(0); expect(b.code).toBe(0);
    const calls = fs.readFileSync(f.capture, "utf8");
    expect((calls.match(/bun install/g) ?? [])).toHaveLength(1);
    expect((calls.match(/bun run svelte:build/g) ?? [])).toHaveLength(1);
    expect((calls.match(/gateway runtime-stop/g) ?? [])).toHaveLength(1);
    expect((calls.match(/gateway local-start/g) ?? [])).toHaveLength(1);
    expect([a.stdout, b.stdout].join("\n")).toContain("offline deployment receipt matches");
  });

  it("holds the checkout-wide runtime exclusion exclusively through the mutable build phase", async () => {
    const f = fixture({ installGate: true });
    const exclusionBase = path.join(f.root, "runtime-exclusion");
    const env = { ...f.env, MSO_RUNTIME_EXCLUSION_DIR: exclusionBase };
    const update = runAsync(env);
    for (let i = 0; i < 120; i++) {
      if (fs.existsSync(f.capture) && fs.readFileSync(f.capture, "utf8").includes("bun install")) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const key = require("node:crypto").createHash("sha256").update(fs.realpathSync(f.repo)).digest("hex");
    const lock = path.join(exclusionBase, key, "runtime.lock");
    expect(fs.existsSync(lock)).toBe(true);
    const during = spawnSync("flock", ["-s", "-n", lock, "-c", "true"], { encoding: "utf8" });
    expect(during.status).not.toBe(0);
    f.releaseInstall();
    const result = await update; expect(result.code).toBe(0);
    const after = spawnSync("flock", ["-s", "-n", lock, "-c", "true"], { encoding: "utf8" });
    expect(after.status).toBe(0);
  });

  it("prints an update notice from cached Git state without touching the web API", () => {
    const f = fixture();
    const result = execFileSync(SCRIPT, ["notice"], { env: f.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    expect(result).toBe("");
    const status = execFileSync(SCRIPT, ["status"], { env: f.env, encoding: "utf8" });
    expect(status).toContain("1.3.0 -> 1.4.0");
  });
});
