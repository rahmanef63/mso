import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";

// A narrow per-branch refspec is what tooling leaves behind, and it makes every
// `git fetch`/`git pull` fail with "fatal: couldn't find remote ref" once that
// branch is deleted. Doctor has to name it, and --fix has to undo it.
const repos: string[] = [];
const repo = (remotes: Record<string, string> = { origin: "https://example.invalid/mso.git" }) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mso-refspec-"));
  repos.push(dir);
  spawnSync("git", ["init", "-q", "-b", "main", dir]);
  for (const [name, url] of Object.entries(remotes)) {
    spawnSync("git", ["-C", dir, "remote", "add", name, url]);
  }
  return dir;
};
const addRefspec = (dir: string, remote: string, spec: string) =>
  spawnSync("git", ["-C", dir, "config", "--add", `remote.${remote}.fetch`, spec]);
const refspecs = (dir: string, remote = "origin") =>
  spawnSync("git", ["-C", dir, "config", "--get-all", `remote.${remote}.fetch`], { encoding: "utf8" })
    .stdout.trim().split("\n").filter(Boolean);
const helpers = (dir: string, call: string) =>
  spawnSync("bash", ["-c", `
set -euo pipefail
ROOT="$PWD"
source scripts/cli/doctor-git.sh
${call} "${dir}"
`], { cwd: process.cwd(), encoding: "utf8" });
const narrow = (dir: string) => helpers(dir, "doctor_narrow_fetch_refspecs");
const repair = (dir: string) => helpers(dir, "doctor_repair_fetch_refspecs");

afterEach(() => {
  for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
});

it("accepts the wildcard refspec git itself writes", () => {
  const dir = repo();
  expect(refspecs(dir)).toEqual(["+refs/heads/*:refs/remotes/origin/*"]);
  const result = narrow(dir);
  expect(result.status).toBe(0);
  expect(result.stdout.trim()).toBe("");
});

it("names a narrow refspec whose branch no longer exists", () => {
  const dir = repo();
  addRefspec(dir, "origin", "+refs/heads/gone-20261128:refs/remotes/origin/gone-20261128");
  const result = narrow(dir);
  expect(result.stdout).toContain("remote.origin.fetch");
  expect(result.stdout).toContain("gone-20261128");
});

it("repairs every narrow refspec back to the wildcard without touching wildcards", () => {
  const dir = repo({ origin: "https://example.invalid/mso.git", fork: "https://example.invalid/fork.git" });
  addRefspec(dir, "origin", "+refs/heads/gone-20261128:refs/remotes/origin/gone-20261128");
  addRefspec(dir, "origin", "+refs/heads/main:refs/remotes/origin/main");
  const before = narrow(dir).stdout;
  expect(before).toContain("remote.origin.fetch");
  expect(before).not.toContain("remote.fork.fetch");

  const result = repair(dir);
  expect(result.status).toBe(0);
  expect(refspecs(dir, "origin")).toEqual(["+refs/heads/*:refs/remotes/origin/*"]);
  expect(refspecs(dir, "fork")).toEqual(["+refs/heads/*:refs/remotes/fork/*"]);
  expect(narrow(dir).stdout.trim()).toBe("");
});

it("reports the installed checkout through mso doctor without a false failure", () => {
  const result = spawnSync("bash", ["-c", `
set -euo pipefail
source scripts/cli/commands-host.sh
ROOT="$PWD"; ENVF=scripts/cli/commands-host.sh
PASS=fixture-password; OS_SESSION_SECRET=fixture-secret
B=http://127.0.0.1:3000; JAR=fixture-cookie
node(){ return 0; }
service_manager_read(){ return 1; }
cli_device(){ printf fixture-device; }
dev_script(){ return 0; }
mso_private_state_remove_file(){ return 0; }
mso_private_state_ensure_file(){ printf '%s' "$1"; }
curl(){ printf '{"status":"ok","service":"mso"}'; }
jget(){ printf '{"authenticated":true}'; }
mso_cmd_host doctor
`], { cwd: process.cwd(), encoding: "utf8", env: { ...process.env, OS_PUBLIC_ORIGIN: "", NEXT_PUBLIC_APP_HOST_TEMPLATE: "" } });
  expect(result.stdout).toContain("git fetch refspecs");
  expect(result.stdout).not.toContain("FAIL  git fetch refspecs");
});
