// Runs the real T3 adapter with a fake release, `curl` and `systemctl`.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const VERSION = "9.9.9";
const ARCH = os.arch() === "arm64" ? "arm64" : "x64";
let dir: string;
let bus: ReturnType<typeof import("node:net").createServer>;
const at = (...parts: string[]) => path.join(dir, ...parts);
const install = (...parts: string[]) => at("home/.local/share/mso/t3", ...parts);
const unit = () => at("home/.config/systemd/user/t3-code.service");

function run(args: string[], mode: string) {
  return spawnSync("bash", [at("scripts/managed-app-t3"), ...args], {
    encoding: "utf8",
    env: { PATH: `${at("bin")}:${process.env.PATH}`, HOME: at("home"), XDG_RUNTIME_DIR: at("run"), FAKE: dir, MODE: mode },
  });
}
function release(name: string) {
  const target = install("releases", name);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "t3"), "#!/bin/sh\n", { mode: 0o755 });
  return target;
}
function script(name: string, body: string) {
  fs.writeFileSync(at("bin", name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-"));
  for (const sub of ["bin", "scripts", "security", "home", "run", "src"]) fs.mkdirSync(at(sub));
  fs.copyFileSync(path.join(__dirname, "managed-app-t3"), at("scripts/managed-app-t3"));
  const name = `t3-${VERSION}-linux-${ARCH}`;
  fs.mkdirSync(at("src", name));
  fs.writeFileSync(at("src", name, "t3"), "#!/bin/sh\necho 9.9.9\n", { mode: 0o755 });
  execFileSync("tar", ["-czf", at("release.tgz"), "-C", at("src"), name]);
  const sha = createHash("sha256").update(fs.readFileSync(at("release.tgz"))).digest("hex");
  const url = (arch: string) => `https://github.com/pingdotgg/t3code/releases/download/v${VERSION}/t3-${VERSION}-linux-${arch}.tar.gz`;
  fs.writeFileSync(at("security/managed-app-artifacts.env"), [
    `T3_VERSION='${VERSION}'`,
    `T3_LINUX_X64_TARBALL_URL='${url("x64")}'`, `T3_LINUX_X64_SHA256='${sha}'`,
    `T3_LINUX_ARM64_TARBALL_URL='${url("arm64")}'`, `T3_LINUX_ARM64_SHA256='${sha}'`, "",
  ].join("\n"));
  script("curl", `for a; do case "$a" in https:*) case "$MODE" in cut) for o; do :; done; echo part >"$o"; exit 56 ;; esac; for o; do :; done; cp "$FAKE/release.tgz" "$o"; exit 0 ;; esac; done; [ "$MODE" = ok ] && [ -e "$FAKE/active" ] && echo t3_session_x`);
  script("systemctl", `echo "$*" >>"$FAKE/calls"; case "$*" in *is-active*) [ "$MODE" = ok ] && [ -e "$FAKE/active" ] ;; *restart*) touch "$FAKE/active" ;; esac`);
  script("journalctl", "exit 0");
  const net = await import("node:net");
  bus = net.createServer();
  await new Promise<void>((resolve) => bus.listen(at("run/bus"), resolve));
});
afterEach(async () => {
  await new Promise((resolve) => bus.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

it("goes back to the previous release when the new one does not start", () => {
  const previous = release("t3-1.0.0-linux-x64");
  fs.symlinkSync(previous, install("current"));
  expect(run(["update", "--yes"], "crash").status).toBe(1);
  expect(fs.readlinkSync(install("current"))).toBe(previous);
});

it("keeps only the current and the replaced release after a healthy update", () => {
  release("t3-0.9.0-linux-x64");
  const previous = release("t3-1.0.0-linux-x64");
  fs.symlinkSync(previous, install("current"));
  const result = run(["update", "--yes"], "ok");
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(fs.readdirSync(install("releases")).sort()).toEqual(["t3-1.0.0-linux-x64", `t3-${VERSION}-linux-${ARCH}`]);
});

it("leaves no partial download behind and does not switch releases", () => {
  expect(run(["install"], "cut").status).toBe(1);
  expect(fs.readdirSync(install("cache"))).toEqual([]);
  expect(fs.existsSync(install("current"))).toBe(false);
});

it("neither overwrites nor deletes a unit the operator wrote", () => {
  fs.mkdirSync(path.dirname(unit()), { recursive: true });
  fs.writeFileSync(unit(), "[Service]\nExecStart=/opt/mine/t3 serve\n");
  expect(run(["install"], "ok").stderr).toContain("was not written by MSO");
  expect(run(["uninstall", "--yes"], "ok").status).toBe(1);
  expect(fs.readFileSync(unit(), "utf8")).toContain("/opt/mine/t3");
});
