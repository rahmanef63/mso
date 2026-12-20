import { mkdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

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

// The MCP token store defaults to ~/.mso/mcp.json. A suite that imports the store
// before pointing OS_MCP_STORE at a fixture would otherwise write test grants into
// the operator's real store (120 "fixture" exec tokens were found there on
// 2026-12-21). Give every worker a throwaway store unless the suite sets its own.
if (!process.env.OS_MCP_STORE) {
  process.env.OS_MCP_STORE = path.join(os.tmpdir(), `mso-vitest-mcp-${process.pid}`, "mcp.json");
}
