import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { requireDastTarget } from "./check-dast-target.mjs";

export function markerName(target) {
  const digest = createHash("sha256").update(requireDastTarget(target));
  for (const file of [".github/workflows/dast.yml", "security/zap-baseline.conf",
    "scripts/check-dast-target.mjs", "scripts/check-zap-report.mjs", "scripts/check-dast-evidence.mjs"]) {
    digest.update("\0").update(readFileSync(file));
  }
  return "zap-gate-passed-" + digest.digest("hex");
}

export function requireEvidence({ runs, artifacts, name, branch, repository, now = Date.now() }) {
  const validRuns = new Map();
  for (const run of runs) {
    if (run.path === ".github/workflows/dast.yml" && run.head_branch === branch &&
        run.head_repository?.full_name === repository && run.repository?.full_name === repository &&
        ["schedule", "workflow_dispatch"].includes(run.event) &&
        run.status === "completed" && run.conclusion === "success" &&
        Number.isSafeInteger(run.id) && run.head_sha) validRuns.set(run.id, run);
  }
  for (const artifact of artifacts) {
    const run = validRuns.get(artifact.workflow_run?.id);
    const created = Date.parse(artifact.created_at);
    if (run && artifact.name === name && artifact.expired === false &&
        artifact.workflow_run.head_sha === run.head_sha && artifact.workflow_run.head_branch === branch &&
        created >= Date.parse(run.run_started_at) && created <= Date.parse(run.updated_at) &&
        created <= now && now - created < 7 * 86400000) return run.id;
  }
  throw new Error("No trusted DAST pass for this target and policy in the last seven days.");
}

function readApi(path) {
  return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", maxBuffer: 8 << 20 }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const name = markerName(process.env.MSO_DAST_URL);
  if (process.argv[2] === "--marker") {
    console.log("marker=" + name);
  } else {
    const { GITHUB_REPOSITORY: repository, DEFAULT_BRANCH: branch } = process.env;
    if (!branch || !repository) throw new Error("Missing trusted repository or default branch.");
    const root = "repos/" + repository + "/actions/";
    const filter = "branch=" + encodeURIComponent(branch) + "&status=success&per_page=100";
    const runs = readApi(root + "workflows/dast.yml/runs?" + filter).workflow_runs;
    const artifacts = readApi(root + "artifacts?name=" + name + "&per_page=100").artifacts;
    const id = requireEvidence({ runs, artifacts, name, branch, repository });
    console.log("Verified DAST evidence from run " + id);
  }
}
