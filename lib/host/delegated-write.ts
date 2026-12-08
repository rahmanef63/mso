import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { HostError } from "./host-error";
import { appDir } from "./path-credentials";
import { isUnderRoot } from "./path-roots";

function absolute(raw: string): string {
  if (raw === "~") return os.homedir();
  if (raw.startsWith("~/")) return path.join(os.homedir(), raw.slice(2));
  return path.resolve(/* turbopackIgnore: true */ raw);
}

async function canonicalProspective(raw: string): Promise<string> {
  const target = absolute(raw);
  let probe = target;
  for (;;) {
    try {
      const real = await fs.realpath(/* turbopackIgnore: true */ probe);
      const remainder = path.relative(probe, target);
      return remainder ? path.join(real, remainder) : real;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      const parent = path.dirname(probe);
      if (parent === probe) return target;
      probe = parent;
    }
  }
}

const BLOCKED_SEGMENTS = new Set([".git", ".husky", ".githooks", ".git-hooks", ".direnv"]);
const BLOCKED_FILES = new Set([".envrc", ".npmrc", ".yarnrc", ".yarnrc.yml", ".bunfig.toml", ".mcp.json"]);
const HOME_CONTROLS = [
  ".config/systemd",
  ".local/share/systemd",
  ".local/bin",
  ".bun/bin",
  ".hermes",
  ".openclaw",
  ".claude",
  ".claude.json",
  ".ssh",
  ".gitconfig",
  ".config/git",
  ".config/autostart",
  ".config/direnv",
  ".config/fish",
  ".bashrc",
  ".bash_profile",
  ".bash_login",
  ".bash_aliases",
  ".profile",
  ".zshrc",
  ".zprofile",
  ".zshenv",
  ".zlogin",
  ".kshrc",
  ".login",
];

function containsExecutableControl(target: string): boolean {
  const segments = target.split(path.sep).filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const next = segments[i + 1];
    if (BLOCKED_SEGMENTS.has(seg) || BLOCKED_FILES.has(seg)) return true;
    if (seg === ".claude" && (!next || next === "hooks" || /^settings(\.[^/]+)?\.json$/i.test(next))) return true;
    if (seg === ".vscode" && (!next || next === "tasks.json" || next === "settings.json")) return true;
    if (seg === ".mso" && (!next || next === "functions.json")) return true;
    if (seg === "systemd" && (!next || next === "user" || next.startsWith("user.") || next.startsWith("user-"))) return true;
  }
  return false;
}

export async function assertDelegatedWritePath(raw: string): Promise<void> {
  const requested = absolute(raw);
  const target = await canonicalProspective(raw);
  // Executable control-plane inputs (git config/hooks, husky, direnv, Claude
  // settings/hooks, user systemd units/control drop-ins, shell startup scripts,
  // and CLI launcher dirs) turn write scope into command execution without exec.
  const controls = [
    appDir(),
    ...HOME_CONTROLS.map(dir => path.join(/* turbopackIgnore: true */ os.homedir(), dir)),
  ];
  const canonical = await Promise.all(controls.map(canonicalProspective));
  if (
    containsExecutableControl(target) ||
    containsExecutableControl(requested) ||
    [...controls, ...canonical].some(control =>
      [requested, target].some(candidate => isUnderRoot(candidate, control) || isUnderRoot(control, candidate)))
  ) {
    throw new HostError("write scope cannot modify executable control-plane inputs; exec authority required");
  }
}
