import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// Runs the REAL installer core and source.sh against a fixture origin. Only the slow
// phases are stubbed; the root refusal is removed because CI containers may be root.
const CORE = fs.readFileSync("scripts/install-core.sh", "utf8");
let root: string, origin: string, home: string, bin: string, core: string, dir: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const stub = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });

function install(args: string[] = [], env: Record<string, string> = {}, file = core) {
  return spawnSync("bash", [file, "--no-onboard", ...args], {
    cwd: home, encoding: "utf8", input: "",
    env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, MSO_REPO: origin, MSO_DIR: dir, MSO_REF: "", MSO_BIND: "", MSO_PORT: "", ...env },
  });
}
function commit(message: string) { git(origin, "add", "-A"); git(origin, "commit", "-qm", message); return git(origin, "rev-parse", "HEAD"); }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mso-first-run-"));
  origin = path.join(root, "origin"); home = path.join(root, "home"); bin = path.join(root, "bin"); dir = path.join(home, "mso");
  for (const d of [origin, home, bin]) fs.mkdirSync(d);
  git(origin, "init", "-q", "-b", "main"); git(origin, "config", "user.name", "f"); git(origin, "config", "user.email", "f@example.test");
  git(origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  const phases = path.join(origin, "scripts/install"); fs.mkdirSync(phases, { recursive: true });
  fs.copyFileSync("scripts/install/source.sh", path.join(phases, "source.sh"));
  fs.writeFileSync(path.join(phases, "cli.sh"), '. "$DIR/scripts/install/source.sh"\n');
  fs.writeFileSync(path.join(phases, "runtime-build.sh"), '[ -z "${FAIL_BUILD:-}" ] || die "build failed"\n');
  fs.writeFileSync(path.join(phases, "service.sh"), "");
  fs.writeFileSync(path.join(phases, "finalize.sh"), 'echo "fresh=$FRESH_INSTALL port=$PORT bind=$BIND dir=$DIR"; rm -f "$INSTALL_PENDING_MARKER"\n');
  commit("first");
  core = path.join(root, "core.sh");
  fs.writeFileSync(core, CORE.replace(/^\[ "\$\(id -u\)" -ne 0 \] \|\| die [^"]*"[^"]*"$/m, ":"));
  stub("bun", "echo 1.4.2"); stub("systemctl", "exit 1");
  // A systemd test host must never run its own sudo. Model only the permission
  // probe here. The service test below explicitly exercises refusal as well.
  stub("sudo", '[[ "$*" == "-n -l" ]]');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("installer first run and re-run", () => {
  it("leaves nothing behind when the requested ref is wrong, so the corrected command works", () => {
    const wrong = install(["--ref", "mian"]);
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toContain("could not fetch requested ref mian");
    const right = install(["--ref", "main"]);
    expect(right.status, right.stderr).toBe(0);
    expect(right.stdout).toContain("fresh=1");
  });

  it("refuses a non-empty directory it does not own without touching it", () => {
    fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, "mine"), "keep");
    expect(install().stderr).toContain("is not empty and is not an MSO checkout");
    expect(fs.readFileSync(path.join(dir, "mine"), "utf8")).toBe("keep");
  });

  it("still treats the re-run after a failed build as a first install", () => {
    expect(install([], { FAIL_BUILD: "1" }).status).not.toBe(0);
    const again = install();
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toContain("fresh=1");
    expect(install().stdout).toContain("fresh=0");
  });

  it("ends on branch main for --ref main, and stays there through a later release install", () => {
    expect(install(["--ref", "main"]).status).toBe(0);
    expect(git(dir, "branch", "--show-current")).toBe("main");
    expect(git(dir, "rev-parse", "--abbrev-ref", "main@{upstream}")).toBe("origin/main");
    fs.writeFileSync(path.join(origin, "next"), "1"); const next = commit("next");
    const release = install(["--ref", next]);
    expect(release.status, release.stderr).toBe(0);
    expect(git(dir, "branch", "--show-current")).toBe("main");
    expect(git(dir, "rev-parse", "HEAD")).toBe(next);
  });

  it("keeps a pinned release install detached", () => {
    expect(install(["--ref", git(origin, "rev-parse", "HEAD")]).status).toBe(0);
    expect(git(dir, "branch", "--show-current")).toBe("");
  });

  it("carries an existing service's port and bind over unless they are given", () => {
    expect(install(["--ref", "main"]).status).toBe(0);
    // systemd_ready reads /proc/1/comm, which a test cannot own.
    const ready = path.join(root, "ready.sh");
    fs.writeFileSync(ready, fs.readFileSync(core, "utf8").replaceAll("systemd_ready()", "systemd_ready() { :; }\nunused_ready()"));
    stub("sudo", "exit 0");
    stub("systemctl", `case "$*" in *WorkingDirectory*) echo "${dir}";; *Environment*) echo "NODE_ENV=production PORT=8088 HOSTNAME=10.0.0.5";; esac`);
    expect(install([], {}, ready).stdout).toContain("port=8088 bind=10.0.0.5");
    expect(install(["--port", "9001"], {}, ready).stdout).toContain("port=9001 bind=10.0.0.5");
    stub("sudo", "exit 1");
    const refused = install([], {}, ready);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("re-run with --no-service");
  });

  it("rejects bad option values and resolves a relative --dir", () => {
    expect(install(["--port"]).stderr).toContain("--port needs a value");
    expect(install(["--port", "80a"]).stderr).toContain("--port must be a number");
    expect(install(["--bind", "a b"]).stderr).toContain("--bind must be");
    expect(install(["--dir", "rel"]).stdout).toContain(`dir=${home}/rel`);
  });

  it("requests unzip for Bun, waits for the apt lock, and pins the Bun release CI uses", () => {
    const start = CORE.indexOf("pkg_install() {"), fn = CORE.slice(start, CORE.indexOf("\nensure_git()", start));
    const tools = CORE.slice(CORE.indexOf("ensure_cli_tools() {"), CORE.indexOf("\nensure_git; ensure_cli_tools"));
    const only = path.join(root, "only"); fs.mkdirSync(only);
    for (const t of ["curl", "jq", "realpath", "stat", "mktemp", "sha256sum", "flock"]) fs.writeFileSync(path.join(only, t), "#!/bin/true\n", { mode: 0o755 });
    fs.writeFileSync(path.join(only, "apt-get"), "#!/bin/true\n", { mode: 0o755 });
    const r = spawnSync("/bin/bash", ["-c", `set -eu\ninfo(){ :; }\nwarn(){ :; }\ndie(){ echo "$*" >&2; exit 1; }\nsudo_do(){ echo "$*"; }\n${fn}\n${tools}\nensure_cli_tools`], { encoding: "utf8", env: { ...process.env, PATH: only } });
    expect(r.stdout).toMatch(/DEBIAN_FRONTEND=noninteractive .*DPkg::Lock::Timeout=300 install .*\bunzip\b/);
    expect(CORE).toContain(`BUN_VERSION="${JSON.parse(fs.readFileSync("package.json", "utf8")).packageManager.split("@")[1]}"`);
  });
});

describe("public bootstrap preflight on Linux", () => {
  function bootstrap(uid: string, coreBody: string, args: string[] = []) {
    const only = path.join(root, "path"); fs.mkdirSync(only, { recursive: true });
    // Forward through the caller's PATH, so wrappers that search PATH themselves keep working.
    for (const t of ["curl", "sha256sum", "mktemp", "rm", "rmdir", "wc", "tail", "grep", "git", "cat"]) {
      fs.writeFileSync(path.join(only, t), `#!/bin/bash\nPATH='${process.env.PATH}' exec ${t} "$@"\n`, { mode: 0o755 });
    }
    fs.writeFileSync(path.join(only, "bash"), '#!/bin/bash\nexec /bin/bash "$@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(only, "uname"), "#!/bin/bash\necho Linux\n", { mode: 0o755 });
    fs.writeFileSync(path.join(only, "id"), `#!/bin/bash\necho ${uid}\n`, { mode: 0o755 });
    const payload = path.join(root, "payload.sh");
    fs.writeFileSync(payload, `echo CORE_RAN\n${"# pad\n".repeat(4000)}${coreBody}\n# MSO_INSTALLER_CORE_EOF\n`);
    const sum = execFileSync("sha256sum", [payload], { encoding: "utf8" }).split(" ")[0];
    return spawnSync("/bin/bash", ["scripts/install.sh", ...args], { encoding: "utf8", input: "", env: { NODE_ENV: "test", HOME: home, TMPDIR: root, PATH: only, MSO_INSTALL_CORE_URL: `file://${payload}`, MSO_INSTALL_CORE_SHA256: sum } });
  }
  it("tells root how to create a user, names a missing unzip, and otherwise hands off", () => {
    expect(bootstrap("0", "# x").stderr).toContain("adduser mso");
    const help = bootstrap("0", "# x", ["--help"]);
    expect(help.stdout, help.stderr).toContain("CORE_RAN");
    expect(bootstrap("1000", "# x").stderr).toContain("sudo apt-get install -y unzip");
    expect(bootstrap("1000", "# unzip").stdout).toContain("CORE_RAN");
  });
});
