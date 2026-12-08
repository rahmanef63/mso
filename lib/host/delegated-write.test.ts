import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appDir } from "./path-credentials";
import { assertDelegatedWritePath } from "./delegated-write";

describe("delegated write control-plane guard", () => {
  it("blocks the live MSO checkout and prospective children", async () => {
    await expect(assertDelegatedWritePath(path.join(appDir(), "package.json"))).rejects.toThrow(/control-plane/);
    await expect(assertDelegatedWritePath(path.join(appDir(), "future", "script.sh"))).rejects.toThrow(/control-plane/);
  });
  it("blocks Git control files in any project", async () => {
    await expect(assertDelegatedWritePath(path.join(os.tmpdir(), "project", ".git", "config"))).rejects.toThrow(/control-plane/);
    await expect(assertDelegatedWritePath(path.join(os.tmpdir(), "project", ".git", "hooks", "post-checkout"))).rejects.toThrow(/control-plane/);
  });
  it("blocks user-systemd unit inputs", async () => {
    await expect(assertDelegatedWritePath(path.join(os.homedir(), ".config/systemd/user/evil.service"))).rejects.toThrow(/control-plane/);
  });
  it("blocks git's own config, which names commands git will run", async () => {
    // core.fsmonitor / core.pager / core.sshCommand / alias.* turn a write-scoped
    // fs_write into command execution on the next git call MSO makes itself.
    await expect(assertDelegatedWritePath(path.join(os.homedir(), ".gitconfig"))).rejects.toThrow(/control-plane/);
    await expect(assertDelegatedWritePath(path.join(os.homedir(), ".config/git/config"))).rejects.toThrow(/control-plane/);
  });
  it("allows ordinary project content", async () => {
    // Positive fixture: a prospective path in the real projects root, never created.
    // os.tmpdir() is not portable here — under Hermes it lives inside ~/.hermes,
    // which is a protected control-plane input, so that path belongs to the negative cases.
    await expect(assertDelegatedWritePath(path.join(os.homedir(), "projects", "mso-delegated-write-fixture", "src", "index.ts"))).resolves.toBeUndefined();
    await expect(assertDelegatedWritePath(path.join(os.homedir(), "projects", "mso-delegated-write-fixture", ".claude", "skills", "guide", "SKILL.md"))).resolves.toBeUndefined();
  });
  it("blocks project hook, direnv, Claude settings, and systemd control paths", async () => {
    const project = path.join(os.homedir(), "projects", "mso-delegated-write-fixture");
    const blocked = [
      path.join(project, ".claude", "settings.json"),
      path.join(project, ".claude", "settings.local.json"),
      path.join(project, ".claude", "hooks", "pre-tool.sh"),
      path.join(project, ".claude"),
      path.join(project, ".husky", "pre-commit"),
      path.join(project, ".husky", "_", "husky.sh"),
      path.join(project, ".githooks", "post-merge"),
      path.join(project, ".envrc"),
      path.join(project, ".direnv", "allow"),
      path.join(project, ".git", "hooks", "pre-push"),
      path.join(project, ".vscode", "tasks.json"),
      path.join(project, ".mso", "functions.json"),
      path.join(project, ".mcp.json"),
      path.join(project, ".npmrc"),
      path.join(os.homedir(), ".config/systemd/user.control/evil.service"),
      path.join(os.homedir(), ".local/share/systemd/user/evil.service"),
      "/etc/systemd/user.control/evil.service",
      "/etc/systemd/user-generators/evil",
      "/run/user/1000/systemd/user/evil.service",
      path.join(os.homedir(), ".bashrc"),
      path.join(os.homedir(), ".zshrc"),
      path.join(os.homedir(), ".config/fish/config.fish"),
      path.join(os.homedir(), ".ssh/authorized_keys"),
      path.join(os.homedir(), ".claude", "settings.json"),
      path.join(os.homedir(), ".claude.json"),
    ];
    for (const target of blocked) {
      await expect(assertDelegatedWritePath(target), target).rejects.toThrow(/control-plane/);
    }
  });
  it("blocks CLI launchers used by managed-app probes", async () => {
    for (const dir of [".local/bin", ".bun/bin", ".hermes", ".openclaw"]) {
      await expect(assertDelegatedWritePath(path.join(os.homedir(), dir, "hermes"))).rejects.toThrow(/control-plane/);
    }
    await expect(assertDelegatedWritePath(path.join(os.homedir(), ".local"))).rejects.toThrow(/control-plane/);
  });
});
