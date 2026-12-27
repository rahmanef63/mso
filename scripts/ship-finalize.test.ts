import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function finalize(scenario: "missing" | "stale" | "failure" | "unlocked") {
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
  writeFileSync(join(cwd, "frontend/svelte/package.json"), "{}");
  if (scenario !== "unlocked") writeFileSync(join(cwd, "frontend/svelte/bun.lock"), "current\n");
  if (scenario === "stale") {
    mkdirSync(deps);
    writeFileSync(join(deps, "revision"), "stale\n");
  }

  // Stop at the build boundary. Never start a real build or contact a service.
  writeFileSync(join(home, ".bun/bin/bun"), `#!/bin/sh
set -eu
printf '%s\\n' "$*" >> "$HOME/calls"
if [ "$*" = "install --frozen-lockfile" ]; then
  [ "$PWD" = "$HOME/repo/frontend/svelte" ]
  [ "$SCENARIO" != failure ] || exit 19
  mkdir -p node_modules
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
  const result = spawnSync("bash", ["scripts/self-update.sh", "--ship-finalize"], {
    cwd, timeout: 10_000, encoding: "utf8",
    env: { HOME: home, PATH: "/usr/bin:/bin", MSO_UPDATE_LOG: log, MSO_EXPECTED_SHA: git("rev-parse", "HEAD"), SCENARIO: scenario },
  });
  expect(result.status, result.stderr).toBe(1);
  return { calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [], log: readFileSync(log, "utf8") };
}

it.each(["missing", "stale"] as const)("restores %s Svelte dependencies before the in-place ship build", scenario => {
  const result = finalize(scenario);
  expect(result.calls).toEqual(["install --frozen-lockfile", "run svelte:build", "verified"]);
  expect(result.log).toContain("in-place Svelte build failed");
});

it("blocks the ship build and restart if the locked installation fails", () => {
  const result = finalize("failure");
  expect(result.calls).toEqual(["install --frozen-lockfile"]);
  expect(result.log).toContain("Svelte UI bun install --frozen-lockfile failed");
});

it("refuses to finalize a release without the Svelte lockfile", () => {
  const result = finalize("unlocked");
  expect(result.calls).toEqual([]);
  expect(result.log).toContain("missing Svelte lockfile");
});
