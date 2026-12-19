import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rustInventory, rustStatus } from "./lib/rust-runtime.mjs";

const roots: string[] = [];
const servers: http.Server[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const server of servers.splice(0)) server.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

async function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mso-rust-identity-"));
  roots.push(root);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("-c", "user.name=MSO Test", "-c", "user.email=test@example.invalid", "commit", "--allow-empty", "-qm", "fixture");
  const head = git("rev-parse", "HEAD");
  const health = { ok: true, runtime: "mso-shell-host", buildSha: head as string | null };
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url!);
    res.end(JSON.stringify(health));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const release = path.join(root, "rust-shell/target/release/mso-shell-host");
  const proc = path.join(root, "proc");
  const pid = path.join(proc, "42");
  const state = path.join(root, "state");
  const dir = path.join(state, createHash("sha256").update(fs.realpathSync(root)).digest("hex"));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  vi.stubEnv("MSO_UPDATE_STATE_DIR", state);
  fs.mkdirSync(path.dirname(release), { recursive: true });
  fs.writeFileSync(release, "artifact");
  fs.mkdirSync(path.join(proc, "net"), { recursive: true });
  fs.writeFileSync(path.join(proc, "net/tcp"),
    `0: 0100007F:${port.toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 0A 0 0 0 0 0 122\n`);
  fs.mkdirSync(path.join(pid, "fd"), { recursive: true });
  fs.symlinkSync(root, path.join(pid, "cwd"));
  fs.writeFileSync(path.join(pid, "comm"), "mso-shell-host\n");
  fs.writeFileSync(path.join(pid, "cmdline"), "mso-shell-host\0--port\0" + "1\0");
  fs.symlinkSync("socket:[122]", path.join(pid, "fd/5"));
  fs.linkSync(release, path.join(pid, "exe"));
  return { root, proc, port: String(port), release, pid, health, requests, marker: path.join(dir, "rust-listeners") };
}

describe("native shell update identity", () => {
  it("checks the owned loopback socket even with Bun listed first and stale arguments", async () => {
    const f = await fixture();
    const bun = path.join(f.proc, "11");
    fs.mkdirSync(bun);
    fs.symlinkSync(f.root, path.join(bun, "cwd"));
    fs.writeFileSync(path.join(bun, "comm"), "bun");
    fs.writeFileSync(path.join(bun, "cmdline"), "bun\0scripts/server.mjs\0");
    expect(rustInventory(f.root, f.proc)).toBe(f.port);
    expect(await rustStatus(f.root, f.port, f.proc)).toBe("matched");
    expect(f.requests).toEqual(["/healthz"]);
    fs.unlinkSync(path.join(f.pid, "comm"));
    f.health.buildSha = f.health.buildSha!.slice(0, 8);
    expect(await rustStatus(f.root, f.port, f.proc)).toBe("stale");
    f.health.buildSha = null;
    expect(await rustStatus(f.root, f.port, f.proc)).toBe("stale");
  });

  it("rejects an old process after artifact replacement before trusting a matching version", async () => {
    const f = await fixture();
    fs.writeFileSync(f.release + ".new", "rebuilt");
    fs.renameSync(f.release + ".new", f.release);
    expect(await rustStatus(f.root, f.port, f.proc)).toBe("different");
    fs.unlinkSync(path.join(f.pid, "exe"));
    expect(await rustStatus(f.root, f.port, f.proc)).toBe("unverified");
    expect(f.requests).toEqual([]);
  });

  it("keeps a missing listener pending across checks and isolates other asset roots", async () => {
    const f = await fixture();
    fs.writeFileSync(path.join(f.pid, "cmdline"), "mso-shell-host\0--assets\0other/frontend/svelte/build\0");
    expect(await rustStatus(f.root, "none", f.proc)).toBe("standalone");
    expect(await rustStatus(f.root, f.port, f.proc)).toBe("missing");
    fs.writeFileSync(f.marker, f.port, { mode: 0o600 });
    expect(await rustStatus(f.root, undefined, f.proc)).toBe("missing");
    fs.writeFileSync(f.marker, "invalid");
    expect(await rustStatus(f.root, undefined, f.proc)).toBe("unverified");
    expect(f.requests).toEqual([]);
  });

  it("rejects symlinks, hard links and non-private pending listener files", async () => {
    const f = await fixture();
    const target = path.join(f.root, "other");
    fs.writeFileSync(target, f.port, { mode: 0o600 });
    fs.symlinkSync(target, f.marker);
    expect(await rustStatus(f.root, undefined, f.proc)).toBe("unverified");
    fs.unlinkSync(f.marker);
    fs.linkSync(target, f.marker);
    expect(await rustStatus(f.root, undefined, f.proc)).toBe("unverified");
    fs.unlinkSync(target);
    fs.chmodSync(f.marker, 0o644);
    expect(await rustStatus(f.root, undefined, f.proc)).toBe("unverified");
    expect(f.requests).toEqual([]);
  });

  it("refuses a checkout state directory replaced by a symlink", async () => {
    const f = await fixture();
    const dir = path.dirname(f.marker);
    fs.renameSync(dir, dir + ".previous");
    fs.symlinkSync(dir + ".previous", dir);
    expect(await rustStatus(f.root, undefined, f.proc)).toBe("unverified");
    expect(f.requests).toEqual([]);
  });

  it("fails closed with ambiguous sockets or unreadable process inventory", async () => {
    const f = await fixture();
    fs.symlinkSync("socket:[123]", path.join(f.pid, "fd/6"));
    fs.appendFileSync(path.join(f.proc, "net/tcp"), "1: 0100007F:017B 00000000:0000 0A 0 0 0 0 0 123\n");
    expect(await rustStatus(f.root, f.port, f.proc)).toBe("unverified");
    expect(await rustStatus(f.root, "none", path.join(f.root, "missing"))).toBe("unverified");
    expect(f.requests).toEqual([]);
  });
});
