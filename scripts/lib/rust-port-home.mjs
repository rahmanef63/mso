import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, device, freePort, ready, send, session } from "./rust-port-shadow.mjs";

export const signed = id => ({ Cookie: "__Host-session=" + session({ device_id: device(id) }) });

export async function response(port, target, headers, method) {
  const r = await send(port, target, { headers, method });

  const fields = ["cache-control", "content-type", "x-content-type-options", "allow"];
  return { status: r.status, body: r.body, headers: Object.fromEntries(fields.map(k => [k, r.headers[k] ?? null])),
    handler: r.headers["x-mso-native-handler"] ?? null };
}

export function shadowHome(overrides = {}) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const bin = name => join(root, "rust-shell/target/debug", name);
  const scratch = mkdtempSync(join(tmpdir(), "mso-shadow-"));
  const home = join(scratch, "home");
  const children = [];
  const env = { PATH: process.env.PATH, HOME: home, NODE_ENV: "production",
    OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_SESSION_SECRET: SECRET, ...overrides };

  async function start(bun, settings = {}, preload) {
    const port = await freePort();
    const child = spawn(bun ? "bun" : bin("mso-server"), bun ?
      [...(preload ? ["--preload", preload] : []), join(root, "scripts/server.mjs"), "--hostname", "127.0.0.1", "--port", String(port)] : [], {
      cwd: scratch, env: { ...env, MSO_SERVER_PORT: String(port), ...settings }, stdio: "ignore",
    });
    children.push(child);
    await ready(port, "/api/health");
    return { child, port };
  }
  async function stop(child) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "exit");
    child.kill("SIGTERM");
    await closed;
  }
  async function close() {
    await Promise.all(children.map(stop));
    rmSync(scratch, { recursive: true, force: true });
  }
  symlinkSync(join(root, "app"), join(scratch, "app"), "dir");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  return { home, start, stop, close };
}
