import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SCRIPT = path.join(process.cwd(), "scripts/mso-update");
const PRIVATE = path.join(process.cwd(), "scripts/lib/private-state.sh");
const UPDATE_STATE = path.join(process.cwd(), "scripts/lib/update-state.sh");
const RUNTIME_EXCLUSION = path.join(process.cwd(), "scripts/lib/runtime-exclusion.sh");
const UPDATE_GATEWAYS = path.join(process.cwd(), "scripts/lib/update-gateway-runtimes.sh");
const SERVICE_UPDATE = path.join(process.cwd(), "scripts/mso-service-update");

export function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

let template: { root: string; repo: string; remote: string; old: string; newer: string } | null = null;
const roots: string[] = [];

export function ensureUpdateTemplate() {
  if (template) return template;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mso-update-tpl-"));
  const repo = path.join(root, "repo"), remote = path.join(root, "remote.git");
  fs.mkdirSync(path.join(repo, "scripts/lib"), { recursive: true }); fs.mkdirSync(path.join(repo, "bin"));
  fs.copyFileSync(PRIVATE, path.join(repo, "scripts/lib/private-state.sh"));
  fs.copyFileSync(UPDATE_STATE, path.join(repo, "scripts/lib/update-state.sh"));
  fs.copyFileSync(RUNTIME_EXCLUSION, path.join(repo, "scripts/lib/runtime-exclusion.sh"));
  fs.copyFileSync(UPDATE_GATEWAYS, path.join(repo, "scripts/lib/update-gateway-runtimes.sh"));
  for (const name of ["update-git-authority.sh", "update-remote-authority.sh"]) {
    fs.copyFileSync(path.join(process.cwd(), "scripts/lib", name), path.join(repo, "scripts/lib", name));
  }
  fs.copyFileSync(SERVICE_UPDATE, path.join(repo, "scripts/mso-service-update"));
  fs.chmodSync(path.join(repo, "scripts/mso-service-update"), 0o755);
  fs.writeFileSync(path.join(repo, "scripts/self-update.sh"), "#!/bin/sh\nprintf 'self-update %s\\n' \"$*\" >> \"$MSO_TEST_CAPTURE\"\n", { mode: 0o755 });
  fs.writeFileSync(path.join(repo, "scripts/verify-build.sh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  fs.writeFileSync(path.join(repo, "scripts/mso-gateway"), `#!/bin/sh
printf 'gateway %s %s\\n' "$*" "\${MSO_GATEWAY_LOCAL_URL:-}" >> "$MSO_TEST_CAPTURE"
case "$1" in
  runtime-assert-update-safe)
    if [ "\${MSO_TEST_UNOWNED_RUNTIME:-0}" = 1 ]; then
      echo 'mso gateway: a loopback MSO runtime is active but is not gateway-owned; stop it before an offline update' >&2
      exit 31
    fi
    echo 'runtime: update-safe' ;;
  runtime-stop)
    [ -n "\${MSO_GATEWAY_RECOVERY_MARKER:-}" ] || exit 9
    mkdir -p "$(dirname "\$MSO_GATEWAY_RECOVERY_MARKER")"
    chmod 700 "$(dirname "\$MSO_GATEWAY_RECOVERY_MARKER")"
    printf '1\\n' > "\$MSO_GATEWAY_RECOVERY_MARKER"; chmod 600 "\$MSO_GATEWAY_RECOVERY_MARKER"
    echo 'runtime: stopped-owned' ;;
  local-start) echo 'runtime: healthy MSO at fixture' ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(repo, "bin/mso"), '#!/bin/sh\nVERSION="1.3.0"\n', { mode: 0o755 });
  fs.mkdirSync(path.join(repo, "node_modules/next/dist/bin"), { recursive: true });
  fs.writeFileSync(path.join(repo, "node_modules/next/dist/bin/next"), "fixture\n");
  git(repo, "init", "-q", "-b", "main"); git(repo, "config", "user.name", "MSO Test"); git(repo, "config", "user.email", "mso@example.invalid");
  git(repo, "add", "."); git(repo, "commit", "-q", "-m", "initial"); const old = git(repo, "rev-parse", "HEAD");
  git(root, "init", "--bare", "-q", remote); git(repo, "remote", "add", "origin", remote); git(repo, "push", "-q", "-u", "origin", "main");
  fs.writeFileSync(path.join(repo, "bin/mso"), '#!/bin/sh\nVERSION="1.4.0"\n', { mode: 0o755 });
  git(repo, "add", "bin/mso");
  git(repo, "commit", "-q", "-m", "new cli"); const newer = git(repo, "rev-parse", "HEAD"); git(repo, "push", "-q", "origin", "main");
  git(repo, "reset", "--hard", "-q", old);
  template = { root, repo, remote, old, newer };
  return template;
}

export function cleanupUpdateTemplate() {
  if (!template) return;
  fs.rmSync(template.root, { recursive: true, force: true });
  template = null;
}

export function cleanupUpdateFixtures() {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
}

export function updateFixture(options: { failInstallOnce?: boolean; activeService?: "same" | "other"; installGate?: boolean; serviceBuild?: "old" | "newer" } = {}) {
  const tpl = ensureUpdateTemplate();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mso-update-")); roots.push(root);
  const repo = path.join(root, "repo"), remote = path.join(root, "remote.git"), bin = path.join(root, "bin"), capture = path.join(root, "capture");
  const installGateFile = path.join(root, "install-gate");
  fs.cpSync(tpl.repo, repo, { recursive: true });
  fs.cpSync(tpl.remote, remote, { recursive: true });
  fs.mkdirSync(bin);
  git(repo, "remote", "set-url", "origin", remote);
  const { old, newer } = tpl;
  if (options.installGate) fs.writeFileSync(installGateFile, "hold\n");
  const serviceRoot = options.activeService === "same" ? repo : options.activeService === "other" ? path.join(root, "other-service") : "";
  if (serviceRoot && serviceRoot !== repo) fs.mkdirSync(serviceRoot, { recursive: true });
  fs.writeFileSync(path.join(bin, "systemctl"), `#!/bin/sh
if [ "$1" = is-active ]; then [ -n "${serviceRoot}" ] && exit 0; exit 3; fi
if [ "$1" = show ]; then printf '%s\n' "${serviceRoot}"; exit 0; fi
if [ "$1" = --user ]; then exit 1; fi
exit 3
`, { mode: 0o755 });
  if (options.serviceBuild) {
    const build = options.serviceBuild === "newer" ? newer.slice(0, 7) : old.slice(0, 7);
    fs.writeFileSync(path.join(bin, "curl"), `#!/bin/sh\nprintf '%s\n' '{"status":"ok","service":"mso","buildSha":"${build}"}'\n`, { mode: 0o755 });
  }
  const failOnce = path.join(root, "fail-install-once");
  fs.writeFileSync(path.join(bin, "bun"), `#!/bin/sh
printf 'bun %s\\n' "$*" >> "${capture}"
if [ "${options.installGate ? "1" : "0"}" = 1 ] && [ "$1" = install ]; then
  i=0
  while [ -f "${installGateFile}" ] && [ "$i" -lt 300 ]; do sleep 0.02; i=$((i+1)); done
fi
if [ "${options.failInstallOnce ? "1" : "0"}" = 1 ] && [ "$1" = install ] && [ ! -f "${failOnce}" ]; then touch "${failOnce}"; exit 23; fi
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "node"), `#!/bin/sh\nprintf 'node %s\\n' "$*" >> "${capture}"\n`, { mode: 0o755 });
  const home = path.join(root, "home");
  const gatewayScope = path.join(home, ".mso/private/gateway/default-scope");
  fs.mkdirSync(gatewayScope, { recursive: true, mode: 0o700 }); fs.chmodSync(path.join(home, ".mso"), 0o700);
  fs.chmodSync(path.join(home, ".mso/private"), 0o700); fs.chmodSync(path.join(home, ".mso/private/gateway"), 0o700);
  fs.writeFileSync(path.join(gatewayScope, "state.json"), JSON.stringify({ root: fs.realpathSync(repo), localUrl: "http://127.0.0.1:4555", runtimeOwned: true, envFile: { path: "/dev/null", dev: null, ino: null } }) + "\n", { mode: 0o600 });
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, MSO_UPDATE_ROOT: repo,
    MSO_TEST_CAPTURE: capture,
    MSO_UPDATE_NOTICE_DIR: path.join(root, "notice"), MSO_UPDATE_STATE_DIR: path.join(root, "update-state"),
    MSO_RUNTIME_EXCLUSION_DIR: path.join(root, "runtime-exclusion"), MSO_UPDATE_LOCAL_URL: "http://127.0.0.1:4555" };
  return { root, repo, remote, old, newer, capture, env, home, releaseInstall: () => fs.rmSync(installGateFile, { force: true }) };
}

export function receipts(base: string) {
  if (!fs.existsSync(base)) return [] as Array<{ path: string; root: string; sha: string }>;
  return fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
    const file = path.join(base, e.name, "deployed.json");
    if (!fs.existsSync(file)) return [];
    return [{ path: file, ...JSON.parse(fs.readFileSync(file, "utf8")) as { root: string; sha: string } }];
  });
}

export function runAsync(env: NodeJS.ProcessEnv) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(SCRIPT, [], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (v) => stdout += v); child.stderr.on("data", (v) => stderr += v);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
