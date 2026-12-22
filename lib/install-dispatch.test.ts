import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import assert from "node:assert/strict";

const bootstrap = readFileSync("scripts/install.sh", "utf8");
const pin = bootstrap.match(/^RELEASE_COMMIT="([0-9a-f]{40})"$/m)?.[1];
const core = [
  "#!/bin/bash", 'printf "%s %s\\n" "$MSO_REF" "$*" > "$LOG"',
  "#" + "x".repeat(20000), "# MSO_INSTALLER_CORE_EOF", "",
].join("\n");
const digest = createHash("sha256").update(core).digest("hex");

function installFixture(platform: string, test: (home: string, run: (...args: string[]) => ReturnType<typeof spawnSync>) => void) {
  const home = mkdtempSync(join(tmpdir(), "mso-install-test-"));
  try {
    const stub = (name: string, body: string) => writeFileSync(join(home, name), "#!/bin/bash\n" + body + "\n", { mode: 0o700 });
    stub("uname", "echo " + platform);
    stub("systemctl", "exit 1");
    // The bootstrap refuses root, and CI containers often run as root.
    stub("id", "echo 1000");
    if (platform === "Darwin") stub("mso", "exit 0");
    writeFileSync(join(home, "install-core.sh"), core);
    writeFileSync(join(home, "install-macos.sh"), execFileSync("git", ["cat-file", "blob", pin + ":scripts/install-macos.sh"]));
    stub("limactl", `case "$1" in
      list) echo mso ;;
      shell)
        [[ "$5" == *'file://'* && "$5" != *'https://'* ]] || exit 93
        if [[ -f "$HOME/tamper" ]]; then echo changed >> "$HOME"/.mso.*/core; fi
        HOME="$HOME/guest" bash -c "$5" ;;
    esac`);
    test(home, (...args) => spawnSync("/bin/bash", ["scripts/install.sh", ...args], {
      env: {
        HOME: home, LOG: join(home, "installed"), PATH: home + ":" + process.env.PATH, MSO_INSTALL_RAW_BASE: "file://" + home,
        MSO_INSTALL_CORE_URL: "file://" + join(home, "install-core.sh"), MSO_INSTALL_CORE_SHA256: digest,
        MSO_INSTALL_URL: "https://example.invalid/other",
      },
    }));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

it("passes a verified local core to Lima and rejects guest-side changes", () => {
  installFixture("Darwin", (home, run) => {
    const log = join(home, "installed");
    const first = run();
    assert.equal(first.status, 0, String(first.stderr));
    assert.equal(readFileSync(log, "utf8").trim(), pin + " --no-service --no-onboard");
    assert.equal(run("--ref", "main").status, 0);
    assert.equal(readFileSync(log, "utf8").trim(), "main --no-service --no-onboard");
    writeFileSync(join(home, "tamper"), "yes");
    assert.equal(run().status, 1);
    assert.equal(readFileSync(log, "utf8").trim(), "main --no-service --no-onboard");
  });
});

it("keeps a newer Linux installation intact until the operator selects a ref", () => {
  installFixture("Linux", (home, run) => {
    const checkout = join(home, "mso");
    execFileSync("git", ["init", "--quiet", checkout]);
    writeFileSync(join(home, "git"), `#!/bin/bash
case "$3" in
  merge-base) [[ "$4" == --is-ancestor && "$5" == "${pin}" && "$6" == HEAD ]] ;;
  rev-parse) echo newer ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    const result = run();
    assert.equal(result.status, 1);
    assert.match(String(result.stderr), /Newer checkout preserved/);
    assert.equal(run("--ref", "main").status, 0);
    assert.equal(readFileSync(join(home, "installed"), "utf8").trim(), pin + " --ref main");
  });
});
