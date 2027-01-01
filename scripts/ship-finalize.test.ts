import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function runUpdate(scenario: "missing" | "stale" | "failure" | "unlocked", mode = "--ship-finalize", attempts = 1) {
  const home = mkdtempSync(join(tmpdir(), "mso-ship-deps-"));
  roots.push(home);
  const cwd = join(home, "repo");
  const deps = join(cwd, "frontend/svelte/node_modules");
  const log = join(home, "update.log");
  const calls = join(home, "calls");
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  for (const dir of [join(home, ".bun/bin"), join(cwd, "scripts/lib"), join(cwd, "frontend/svelte")]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const file of ["self-update.sh", "lib/update-git-authority.sh", "lib/update-remote-authority.sh", "lib/promote-build.sh"]) {
    copyFileSync(join("scripts", file), join(cwd, "scripts", file));
  }
  writeFileSync(join(cwd, ".gitignore"), "node_modules/\n");
  writeFileSync(join(cwd, "frontend/svelte/package.json"), JSON.stringify({
    dependencies: { "@fontsource-variable/plus-jakarta-sans": "6.0.2" },
  }));
  if (scenario !== "unlocked") writeFileSync(join(cwd, "frontend/svelte/bun.lock"), "current\n");
  if (scenario === "stale") {
    mkdirSync(deps);
    writeFileSync(join(deps, "revision"), "stale\n");
  }

  // Stop at verification so no build is promoted and no real service is reached.
  writeFileSync(join(cwd, "scripts/verify-build.sh"), `#!/bin/bash
set -eu
echo verify >> "$HOME/calls"
cd frontend/svelte
cmp bun.lock node_modules/revision
test -f node_modules/@fontsource-variable/plus-jakarta-sans/index.css
echo resolved >> "$HOME/calls"
exit 40
`);
  writeFileSync(join(home, ".bun/bin/bun"), `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$HOME/calls"
if [ "$*" = "install --frozen-lockfile" ]; then
  [ "$PWD" = "$HOME/repo/frontend/svelte" ]
  [ "$SCENARIO" != failure ] || exit 19
  mkdir -p node_modules/@fontsource-variable/plus-jakarta-sans
  touch node_modules/@fontsource-variable/plus-jakarta-sans/index.css
  cp bun.lock node_modules/revision
  exit 0
fi
if [ "$*" = "run svelte:build" ]; then
  cmp frontend/svelte/bun.lock frontend/svelte/node_modules/revision && echo verified >> "$HOME/calls"
fi
exit 20
`, { mode: 0o700 });
  writeFileSync(join(home, ".bun/bin/systemctl"), '#!/bin/sh\necho unexpected-service >> "$HOME/calls"\nexit 1\n', { mode: 0o700 });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "ship fixture");
  git("remote", "add", "origin", ".");
  git("fetch", "-q", "origin", "main");
  const head = git("rev-parse", "HEAD");
  for (let i = 0; i < attempts; i++) {
    const result = spawnSync("bash", ["scripts/self-update.sh", mode], {
      cwd, timeout: 10_000, encoding: "utf8",
      env: { HOME: home, PATH: "/usr/bin:/bin", MSO_UPDATE_LOG: log, MSO_EXPECTED_SHA: head, SCENARIO: scenario },
    });
    expect(result.status, result.stderr).toBe(1);
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("status", "--porcelain")).toBe("");
  }
  return { calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [], log: readFileSync(log, "utf8") };
}

it.each(["missing", "stale"] as const)("restores %s Svelte dependencies before the in-place ship build", scenario => {
  const result = runUpdate(scenario);
  expect(result.calls).toEqual(["install --frozen-lockfile", "run svelte:build", "verified"]);
  expect(result.log).toContain("in-place Svelte build failed");
});

it("blocks the ship build and restart if the locked installation fails", () => {
  const result = runUpdate("failure");
  expect(result.calls).toEqual(["install --frozen-lockfile"]);
  expect(result.log).toContain("Svelte UI bun install --frozen-lockfile failed");
});

it("refuses to finalize a release without the Svelte lockfile", () => {
  const result = runUpdate("unlocked");
  expect(result.calls).toEqual([]);
  expect(result.log).toContain("missing Svelte lockfile");
});

it.each(["missing", "stale"] as const)("resolves %s UI dependencies before each rebuild gate", scenario => {
  const result = runUpdate(scenario, "--rebuild-only", 2);
  const attempt = ["install --frozen-lockfile", "verify", "resolved"];
  expect(result.calls).toEqual([...attempt, ...attempt]);
  expect(result.log).toContain("out-of-tree verification failed");
});

it("stops a rebuild before verification on a failed install or missing lockfile", () => {
  const failed = runUpdate("failure", "--rebuild-only");
  expect(failed.calls).toEqual(["install --frozen-lockfile"]);
  expect(failed.log).toContain("Svelte UI bun install --frozen-lockfile failed");
  const unlocked = runUpdate("unlocked", "--rebuild-only");
  expect(unlocked.calls).toEqual([]);
  expect(unlocked.log).toContain("missing Svelte lockfile");
});
