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

function containsGitControl(target: string): boolean {
  return target.split(path.sep).filter(Boolean).includes(".git");
}

export async function assertDelegatedWritePath(raw: string): Promise<void> {
  const requested = absolute(raw);
  const target = await canonicalProspective(raw);
  // Git's OWN config is executable control plane, not user data: `core.fsmonitor`,
  // `core.pager`, `core.sshCommand`, `diff.external` and `alias.*` all name a
  // command git will run, and MSO itself spawns git (project-experience.ts). A
  // write-scoped bearer that could rewrite ~/.gitconfig therefore had command
  // execution on every later git call without ever touching the exec scope.
  // Blocking the whole file is the honest guard: nothing legitimate writes a
  // global git config through the FS API, and ~/.config/git/config is the same
  // file by another path (git reads $XDG_CONFIG_HOME/git/config too).
  const controls = [
    appDir(),
    ...[".config/systemd/user", ".local/bin", ".bun/bin", ".hermes", ".openclaw", ".gitconfig", ".config/git"]
      .map(dir => path.join(/* turbopackIgnore: true */ os.homedir(), dir)),
  ];
  const canonical = await Promise.all(controls.map(canonicalProspective));
  if (
    containsGitControl(target) ||
    containsGitControl(requested) ||
    [...controls, ...canonical].some(control =>
      [requested, target].some(candidate => isUnderRoot(candidate, control) || isUnderRoot(control, candidate)))
  ) {
    throw new HostError("write scope cannot modify executable control-plane inputs; exec authority required");
  }
}
