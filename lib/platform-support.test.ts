import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PLATFORM_INSTALL_GUIDES } from "./platform-install-guides";
import { PLATFORM_SUPPORT, platformSupport } from "./platform-support";

const ROOT = path.join(__dirname, "..");
const INSTALLER_PATH = path.join(ROOT, "scripts/install.sh");
const INSTALLER = fs.readFileSync(INSTALLER_PATH, "utf8");
const INSTALL_CORE = fs.readFileSync(path.join(ROOT, "scripts/install-core.sh"), "utf8");
const MACOS_INSTALLER = fs.readFileSync(path.join(ROOT, "scripts/install-macos.sh"), "utf8");
const TERMUX_INSTALLER = fs.readFileSync(path.join(ROOT, "scripts/install-termux.sh"), "utf8");
const WINDOWS_INSTALLER = fs.readFileSync(path.join(ROOT, "scripts/install-windows.ps1"), "utf8");

const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
// The bootstrap pins a release: payload digests describe that commit, not the working tree.
const RELEASE_COMMIT = INSTALLER.match(/^RELEASE_COMMIT="([0-9a-f]{40})"$/m)?.[1] ?? "";
const releaseBlob = (rel: string) =>
  execFileSync("git", ["cat-file", "blob", `${RELEASE_COMMIT}:${rel}`], { cwd: ROOT, maxBuffer: 8 << 20 });

function dispatcherSmoke(uname: string, extraEnv: Partial<NodeJS.ProcessEnv> = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mso-platform-dispatch-"));
  const log = path.join(tmp, "dispatch.log");
  const raw = path.join(tmp, "raw");
  fs.mkdirSync(raw);
  for (const name of ["install-core.sh", "install-macos.sh", "install-termux.sh"]) {
    fs.writeFileSync(path.join(raw, name), releaseBlob(`scripts/${name}`));
  }
  fs.writeFileSync(path.join(tmp, "uname"), "#!/bin/sh\nprintf '%s\\n' \"$FAKE_UNAME\"\n", { mode: 0o755 });
  fs.writeFileSync(
    path.join(tmp, "bash"),
    `#!/bin/sh
[ "\${1:-}" = -n ] && exit 0
if grep -q 'macOS compatibility bootstrap' "\${1:-}" 2>/dev/null; then printf macos >"$MSO_TEST_DISPATCH_LOG"; fi
if grep -q 'Termux is only the launcher' "\${1:-}" 2>/dev/null; then printf 'android %s %s' "\${MSO_TERMUX_REF:-}" "\${MSO_TERMUX_INSTALL_URL:-}" >"$MSO_TEST_DISPATCH_LOG"; fi
exit 0
`,
    { mode: 0o755 },
  );
  const result = spawnSync("/bin/bash", [INSTALLER_PATH], {
    cwd: ROOT,
    env: {
      ...process.env,
      ...extraEnv,
      PATH: `${tmp}:${process.env.PATH ?? ""}`,
      HOME: tmp,
      FAKE_UNAME: uname,
      MSO_TEST_DISPATCH_LOG: log,
      MSO_INSTALL_RAW_BASE: `file://${raw}`,
    },
    encoding: "utf8",
  });
  const dispatched = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  fs.rmSync(tmp, { recursive: true, force: true });
  return { ...result, dispatched };
}

describe("MSO platform support contract", () => {
  it("keeps every published machine/client platform visible", () => {
    expect(PLATFORM_SUPPORT.map((item) => item.id)).toEqual([
      "linux",
      "macos",
      "windows",
      "android",
      "ios",
    ]);
  });

  it("keeps every platform guide detailed and link-backed", () => {
    for (const platform of PLATFORM_SUPPORT) {
      const guide = PLATFORM_INSTALL_GUIDES[platform.id];
      expect(guide.id).toBe(platform.id);
      expect(guide.prerequisites.length).toBeGreaterThanOrEqual(3);
      expect(guide.steps.length).toBeGreaterThanOrEqual(5);
      expect(guide.troubleshooting.length).toBeGreaterThanOrEqual(3);
      expect(guide.links.length).toBeGreaterThanOrEqual(4);
      for (const link of guide.links) expect(link.href).toMatch(/^https:\/\//);
    }
  });

  it("prevents macOS from silently disappearing from install UX", () => {
    const mac = platformSupport("macos");
    expect(mac.installCommand).toContain("scripts/install.sh");
    expect(mac.mode).toBe("linux-guest-host");
    expect(INSTALLER).toContain("Darwin)");
    expect(MACOS_INSTALLER).toContain("limactl");
  });

  it("keeps truthful host boundaries", () => {
    expect(platformSupport("linux").mode).toBe("native-host");
    expect(platformSupport("windows").mode).toBe("linux-guest-host");
    expect(platformSupport("android").mode).toBe("linux-guest-host");
    expect(platformSupport("ios").mode).toBe("client");
    expect(platformSupport("ios").installCommand).toBeUndefined();
    expect(WINDOWS_INSTALLER).toContain("WSL2");
  });

  it("pins compatibility bootstraps from the public dispatcher", () => {
    expect(INSTALLER).toContain('MACOS_SHA256="' + sha256(releaseBlob("scripts/install-macos.sh")) + '"');
    expect(INSTALLER).toContain('TERMUX_SHA256="' + sha256(releaseBlob("scripts/install-termux.sh")) + '"');
    expect(TERMUX_INSTALLER).toContain('GUEST_INSTALL_SHA256_DEFAULT="' + sha256(INSTALL_CORE) + '"');
    expect(INSTALLER).toContain("*/com.termux/files/usr)");
    expect(INSTALLER).toContain("MINGW*|MSYS*|CYGWIN*)");
  });

  it("keeps the Windows bootstrap structurally singular", () => {
    expect(WINDOWS_INSTALLER.split("$Script = @'").length - 1).toBe(1);
    expect(WINDOWS_INSTALLER.split("\n'@\n").length - 1).toBe(1);
    expect(WINDOWS_INSTALLER.split("Installing/updating MSO inside WSL2").length - 1).toBe(1);
    expect(WINDOWS_INSTALLER).toContain('Get-Command "wsl.exe"');
    expect(WINDOWS_INSTALLER).toContain('Where-Object { $_ -and ($_ -notlike "docker-desktop*") }');
  });

  it("refuses WSL1 and ambiguous distro choices before running the guest installer", () => {
    expect(WINDOWS_INSTALLER).toContain("wsl.exe --list --verbose");
    expect(WINDOWS_INSTALLER).toContain('if ($Version -ne "2")');
    expect(WINDOWS_INSTALLER).toContain('elseif ($Distros.Count -eq 1)');
    expect(WINDOWS_INSTALLER).toContain("Multiple WSL distros are installed");
    expect(WINDOWS_INSTALLER).toContain("wsl --set-version $Distro 2");
    expect(WINDOWS_INSTALLER).toContain(String.raw`"^\*?\s*"`);
    expect(WINDOWS_INSTALLER).not.toContain(String.raw`"^\\*?\\s*"`);
    expect(WINDOWS_INSTALLER.indexOf('if ($Version -ne "2")')).toBeLessThan(
      WINDOWS_INSTALLER.indexOf("Installing/updating MSO inside WSL2"),
    );
  });

  it("prevents Termux recursion inside the Ubuntu guest", () => {
    expect(TERMUX_INSTALLER).toContain('proot-distro login "$DISTRO" --user "$GUEST_USER" -- /usr/bin/env -i');
    expect(TERMUX_INSTALLER).not.toMatch(/\/bin\/bash -lc(?:\s|['"])/);
  });

  it("keeps guest-side shell variables literal until guest execution", () => {
    expect(MACOS_INSTALLER).toContain('export PATH="\\$HOME/.local/bin:\\$HOME/.bun/bin:\\$PATH"');
    expect(MACOS_INSTALLER).toContain('exec mso "\\$@"');
    expect(WINDOWS_INSTALLER).toContain("$Script = @'");
    expect(WINDOWS_INSTALLER).toContain('export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"');
  });

  it("actually routes Darwin and Termux through verified compatibility payloads", () => {
    const mac = dispatcherSmoke("Darwin");
    expect(mac.status, mac.stderr).toBe(0);
    expect(mac.dispatched).toBe("macos");

    const android = dispatcherSmoke("Linux", { PREFIX: "/data/data/com.termux/files/usr" });
    expect(android.status, android.stderr).toBe(0);
    expect(android.dispatched.split(" ")[0]).toBe("android");
    // Termux builds the pinned release commit from the pinned core, not main.
    expect(android.dispatched.split(" ")[1]).toBe(RELEASE_COMMIT);
    expect(android.dispatched.split(" ")[2]).toMatch(/\/install-core\.sh$/);
  });

  it("redirects Windows POSIX shells to the PowerShell/WSL2 entrypoint", () => {
    const windows = dispatcherSmoke("MINGW64_NT-10.0");
    expect(windows.status).toBe(64);
    expect(windows.stdout).toContain("install-windows.ps1");
    expect(windows.stdout).toContain("WSL2");
  });
});
