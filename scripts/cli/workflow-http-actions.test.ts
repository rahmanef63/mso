import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const directory = mkdtempSync(path.join(os.tmpdir(), "mso-cli-http-action-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const log = path.join(directory, "argv");
// `jq` and `req` record their arguments, which is what other processes on the host can read.
const script = `set -euo pipefail
B=http://localhost; die() { echo "$*" >&2; exit 2; }
jq() { printf '%s\\n' "$*" >>"$ARGV_LOG"; command jq "$@"; }
req() { printf '%s\\n' "$*" >>"$ARGV_LOG"; case "$*" in *"-d @-"*) cat ;; esac; }
jget() { req "$B$1"; }; jpost() { printf '%s' "$2"; }; enc() { printf '%s' "$1"; }
source scripts/cli/workflows.sh; run_workflow "$@"`;
const mso = (args: string[], input = "") => {
  writeFileSync(log, "");
  return spawnSync("bash", ["-c", script, "mso", ...args], { encoding: "utf8", input, env: { ...process.env, ARGV_LOG: log } });
};

describe("workflow http action verbs", () => {
  it("reads a secret from STDIN and never puts it in an argument", () => {
    const result = mso(["variable-set", "STATUS_TOKEN", "--secret", "--input", "-"], '"fixture-secret-0001"');
    expect(JSON.parse(result.stdout)).toEqual({ action: "variable_set", key: "STATUS_TOKEN", value: "fixture-secret-0001", secret: true });
    expect(readFileSync(log, "utf8")).toContain("-d @-");
    expect(readFileSync(log, "utf8")).not.toContain("fixture-secret");
  });

  it("requires the reviewed revision to authorize", () => {
    expect(mso(["http-authorize", "status_update"]).status).toBe(2);
    expect(JSON.parse(mso(["http-authorize", "status_update", "--revision", "abc"]).stdout)).toEqual({ action: "http_action_authorize", id: "status_update", expected_revision: "abc" });
  });

  it("maps save, revoke and delete to their actions", () => {
    expect(JSON.parse(mso(["http-save", "--input", '{"id":"a"}']).stdout)).toEqual({ action: "http_action_save", definition: { id: "a" } });
    expect(JSON.parse(mso(["http-revoke", "a"]).stdout)).toEqual({ action: "http_action_revoke", id: "a" });
    expect(JSON.parse(mso(["http-delete", "a"]).stdout)).toEqual({ action: "http_action_delete", id: "a" });
  });
});
