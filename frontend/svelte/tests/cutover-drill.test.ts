import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { shellHostArtifact } from "../../../scripts/lib/cutover-host.mjs";
import { runCutoverDrill } from "../../../scripts/cutover-drill.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const DRILL_SCRIPT = path.join(REPO_ROOT, "scripts/cutover-drill.mjs");
// The drill builds the Rust shell host. Hosts without a Rust toolchain skip it with
// a reason instead of failing; CI installs cargo and runs the real assertion.
const CARGO_MISSING = spawnSync("cargo", ["--version"], { stdio: "ignore" }).status !== 0;
const skipWithoutCargo = CARGO_MISSING ? "cargo is not installed on this host" : false;
// Live native stats read Linux /proc. macOS and Windows keep the suite green
// without pretending those hosts published a Linux snapshot.
const skipDrill = process.platform === "linux" ? skipWithoutCargo : "native metrics drill runs on Linux";

test("the cutover drill uses Cargo's shell executable even outside the checkout", () => {
  const artifact = { reason: "compiler-artifact", target: { name: "mso-shell-host", kind: ["bin"] } };
  const unrelated = [
    { ...artifact, target: { name: "other", kind: ["bin"] }, executable: "/tmp/other" },
    { ...artifact, executable: null },
    { reason: "build-finished", success: true },
  ];
  const output = unrelated.map(row => JSON.stringify(row)).join("\n");
  assert.throws(() => shellHostArtifact(output), /mso-shell-host/);
  const executable = "/shared target/release/mso-shell-host";
  assert.equal(shellHostArtifact(`${JSON.stringify({ ...artifact, executable })}\n${output}\n`), executable);
});

test("runCutoverDrill verifies hybrid cutover, native endpoints, rollback, fail-safe, and state immutability", { skip: skipDrill }, async () => {
  const result = await runCutoverDrill({ repoRoot: REPO_ROOT });

  assert.equal(result.pass, true);
  assert.equal(result.cutoverVerified, true);
  assert.equal(result.nativeEndpointsVerified, true);
  assert.equal(result.rollbackVerified, true);
  assert.equal(result.failSafeFallbackVerified, true);
  assert.equal(result.stateChecksumsIdentical, true);
  assert.equal(result.upstreamNativeCalls, 0);

  assert.equal(result.checks.healthzRuntime, "mso-shell-host");
  assert.equal(result.checks.cspNonceVerified, true);
  assert.equal(result.checks.sysStatsHandler, "sys_metrics");
  assert.equal(result.checks.fsListHandler, "fs_jail");
  assert.equal(result.checks.fsReadHandler, "fs_jail");
  assert.equal(result.checks.fsEnvDeniedStatus, 403);

  assert.equal(result.rollbackPlan.toRuntime, "bun");
  assert.equal(result.rollbackPlan.bunIntact, true);
  assert.equal(result.rollbackPlan.stateConversionRequired, false);

  assert.equal(result.failSafeSelection.runtime, "bun");
  assert.equal(result.failSafeSelection.fallback, true);
  assert.equal(result.failSafeSelection.reason, "missing_rust_binary");
  assert.deepEqual(result.stateFiles, ["devices.json", "prefs.json", "sessions.json"]);
});

test("scripts/cutover-drill.mjs CLI prints structured JSON passing report", { skip: skipDrill }, () => {
  const raw = execFileSync(process.execPath, [DRILL_SCRIPT], { cwd: REPO_ROOT, encoding: "utf8" });
  const parsed = JSON.parse(raw);

  assert.equal(parsed.pass, true);
  assert.equal(parsed.cutoverVerified, true);
  assert.equal(parsed.nativeEndpointsVerified, true);
  assert.equal(parsed.rollbackVerified, true);
  assert.equal(parsed.failSafeFallbackVerified, true);
  assert.equal(parsed.stateChecksumsIdentical, true);
  assert.equal(parsed.upstreamNativeCalls, 0);
});
