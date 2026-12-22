// Runs the real Docker adapters against a stateful fake `docker`: a failed update
// must leave the previous container in place, not an empty slot.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.join(__dirname, "..");
const FAKE = `#!/usr/bin/env bash
C="$FAKE/containers"; mkdir -p "$C"
echo "$*" >>"$FAKE/calls"
last="\${@: -1}"
[ "$1" = container ] && shift
case "$1" in
  version) echo 27 ;;
  info) echo overlay2 ;;
  pull|network) [ "$1" = pull ] ;;
  image) echo "x@\${FAKE_DIGEST}" ;;
  ps) ls "$C" ;;
  inspect)
    [ -d "$C/$last" ] || exit 1
    case "$*" in
      *Mounts*) cat "$C/$last/mount" ;;
      *State.Running*) cat "$C/$last/running" ;;
      *Config.Image*) cat "$C/$last/image" ;;
      *) echo ;;
    esac ;;
  stop) echo false >"$C/$last/running" ;;
  start) echo true >"$C/$last/running" ;;
  rename) [ ! -e "$C/$3" ] && mv "$C/$2" "$C/$3" ;;
  rm) shift; [ "$1" != -f ] || shift; for n in "$@"; do rm -rf "$C/$n"; done ;;
  run)
    case "$*" in *--rm*) exit 0 ;; esac
    while [ $# -gt 0 ]; do [ "$1" = --name ] && name="$2"; shift; done
    mkdir "$C/$name"; echo new >"$C/$name/image"
    [ "$FAKE_RUN" != bind-error ] || { echo false >"$C/$name/running"; echo "address already in use" >&2; exit 125; }
    [ "$FAKE_RUN" = crash ] && echo false >"$C/$name/running" || echo true >"$C/$name/running" ;;
esac
`;

let dir: string;
const container = (name: string, field: string) => {
  try { return fs.readFileSync(path.join(dir, "containers", name, field), "utf8").trim(); } catch { return null; }
};
function plant(name: string, fields: Record<string, string>) {
  const target = path.join(dir, "containers", name);
  fs.mkdirSync(target, { recursive: true });
  for (const [field, value] of Object.entries(fields)) fs.writeFileSync(path.join(target, field), `${value}\n`);
}
function run(script: string, args: string[], mode: string, digest: string) {
  return spawnSync("bash", [path.join(ROOT, "scripts", script), ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, HOME: path.join(dir, "home"), XDG_RUNTIME_DIR: "/nonexistent", FAKE: dir, FAKE_RUN: mode, FAKE_DIGEST: digest },
  });
}
const lock = (key: string) =>
  new RegExp(`^${key}='([^']+)'`, "m").exec(fs.readFileSync(path.join(ROOT, "security/managed-app-artifacts.env"), "utf8"))![1]!;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "mapp-docker-"));
  fs.mkdirSync(path.join(dir, "bin"));
  fs.mkdirSync(path.join(dir, "home"));
  fs.writeFileSync(path.join(dir, "bin/docker"), FAKE, { mode: 0o755 });
  // Healthy exactly when the replacement is meant to come up.
  fs.writeFileSync(path.join(dir, "bin/curl"), '#!/bin/sh\n[ "$FAKE_RUN" = ok ]\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "bin/sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "bin/systemctl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  // A uid without a /run/user bus: on a systemd machine the real one selects the native Hermes path.
  fs.writeFileSync(path.join(dir, "bin/id"), '#!/bin/sh\n[ "$1" = -u ] && echo 4000000000 || PATH=/usr/bin:/bin exec id "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "bin/loginctl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe.each([
  ["n8n", "N8N_IMAGE_REF", ".n8n"],
  ["9router", "NINE_ROUTER_IMAGE_REF", ".9router"],
])("%s container replacement", (app, ref, data) => {
  const script = `managed-app-${app}`;
  const digest = () => lock(ref).split("@")[1]!;
  const old = (extra = {}) => plant(app, { image: "old", running: "true", mount: path.join(dir, "home", data), ...extra });

  it.each(["bind-error", "crash"])("puts the previous container back after %s", (mode) => {
    old();
    const result = run(script, ["update", "--yes"], mode, digest());
    expect(result.status).not.toBe(0);
    expect(container(app, "image")).toBe("old");
    expect(container(app, "running")).toBe("true");
    expect(container(`${app}.mso-previous`, "image")).toBeNull();
  });

  it("drops the previous container only once the new one is healthy", () => {
    old();
    const result = run(script, ["update", "--yes"], "ok", digest());
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(container(app, "image")).toBe("new");
    expect(container(`${app}.mso-previous`, "image")).toBeNull();
  });

  it("keeps a slow but running replacement and the parked original", () => {
    old();
    expect(run(script, ["update", "--yes"], "slow", digest()).status).toBe(1);
    expect(container(app, "image")).toBe("new");
    expect(container(`${app}.mso-previous`, "image")).toBe("old");
  });

  it("refuses to replace a same-named container that keeps its data elsewhere", () => {
    old({ mount: "/var/lib/docker/volumes/mine/_data" });
    const result = run(script, ["update", "--yes"], "ok", digest());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("refusing to replace");
    expect(container(app, "image")).toBe("old");
    expect(container(app, "running")).toBe("true");
  });
});

describe("Hermes Docker runtime", () => {
  it("updates a container that still carries the previously pinned digest", () => {
    plant("hermes", { image: `nousresearch/hermes-agent@sha256:${"a".repeat(64)}`, running: "true" });
    const result = run("managed-app-install", ["hermes", "update", "--yes"], "ok", "");
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(container("hermes", "image")).toBe("new");
  });

  it("neither replaces nor uninstalls an unrelated container named hermes", () => {
    plant("hermes", { image: "someone/hermes:1", running: "true" });
    expect(run("managed-app-install", ["hermes", "update", "--yes"], "ok", "").stderr).toContain("unrelated image");
    run("managed-app-install", ["hermes", "uninstall", "--yes"], "ok", "");
    expect(container("hermes", "image")).toBe("someone/hermes:1");
  });
});
