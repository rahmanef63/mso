import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

// Operator machines often sign commits and enable fsmonitor globally. Those
// settings are inherited by every fixture `git` and stall past the 15s suite
// timeout when many workers create repositories at once. Keep any config the
// environment already injected, then force the two safe overrides.
const gitConfigCount = Number.parseInt(process.env.GIT_CONFIG_COUNT ?? "0", 10);
const gitConfigBase = Number.isInteger(gitConfigCount) && gitConfigCount > 0 ? gitConfigCount : 0;
[["commit.gpgsign", "false"], ["core.fsmonitor", "false"]].forEach(([key, value], offset) => {
  const index = gitConfigBase + offset;
  process.env[`GIT_CONFIG_KEY_${index}`] = key;
  process.env[`GIT_CONFIG_VALUE_${index}`] = value;
});
process.env.GIT_CONFIG_COUNT = String(gitConfigBase + 2);

// A shared host may point TMPDIR at a protected control-plane directory (Hermes
// uses ~/.hermes/cache/scratch), so fixture temp dirs inherit it and every
// write-scope test fails on the delegated-write guard instead of its own
// assertion. Move this worker's temp root somewhere harmless before any test
// module calls os.tmpdir().
const real = (candidate: string): string => {
  try {
    return realpathSync(candidate);
  } catch {
    return path.resolve(candidate);
  }
};
const under = (target: string, root: string): boolean =>
  target === root || target.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
const protectedRoots = [
  ...["/.hermes", "/.config/systemd/user", "/.local/bin", "/.bun/bin", "/.openclaw"].map((dir) =>
    real(os.homedir() + dir),
  ),
  real(process.cwd()),
];

if (protectedRoots.some((root) => under(real(os.tmpdir()), root))) {
  const usable = [path.join(process.cwd(), "node_modules", ".mso-test-tmp"), "/tmp"]
    .map((candidate) => {
      try {
        mkdirSync(candidate, { recursive: true });
        return real(candidate);
      } catch {
        return "";
      }
    })
    .find((candidate) => candidate && !protectedRoots.some((root) => under(candidate, root)));
  if (usable) {
    process.env.TMPDIR = usable;
    process.env.TMP = usable;
    process.env.TEMP = usable;
  }
}

// Never inherit an operator's token store. Each suite can still select a
// fixture before importing store-state. The store creates this directory
// lazily, so suites that never use MCP leave no files behind.
process.env.OS_MCP_STORE = path.join(os.tmpdir(), `mso-vitest-mcp-${randomUUID()}`, "mcp.json");

// The same rule for everything else below `~`. More than forty stores default to `~/.mso/...`, and
// suites that forgot to redirect one wrote to the operator's real auth-devices.json (a new session
// policy), agent settings.json and private stores. Each test file gets an empty private home, and
// OS_* settings of the surrounding shell (an MSO terminal exports them) do not reach the tests.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("OS_") && name !== "OS_MCP_STORE" && name !== "OS_TOOL_FORGE_NODE_IMAGE") delete process.env[name];
}
const operatorHome = os.homedir();
// Toolchains found through the home directory keep working; none of these hold MSO state.
for (const [name, directory] of [["BUN_INSTALL", ".bun"], ["CARGO_HOME", ".cargo"], ["RUSTUP_HOME", ".rustup"], ["PLAYWRIGHT_BROWSERS_PATH", ".cache/ms-playwright"]] as const) {
  const candidate = path.join(operatorHome, directory);
  if (!process.env[name] && existsSync(candidate)) process.env[name] = candidate;
}
const testHome = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mso-vitest-home-")));
process.env.HOME = testHome;
// An interactive shell saves its history to that home as it exits, which can be while the home is removed.
process.env.HISTFILE = "";
afterAll(() => rmSync(testHome, { recursive: true, force: true }));
