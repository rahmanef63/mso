import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { RUST_BIN, runDeepLinkSuite, startRustHost } from "./_os-matrix-servers.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const authority = fileURLToPath(new URL("../../../scripts/test-support/rust-matrix-authority.mjs", import.meta.url));
const linux = process.platform === "linux";
const stats = "/api/v1/sys/stats";
const devices = "/api/auth/devices";
const listRoute = dir => `/api/v1/fs/list?path=${encodeURIComponent(dir)}`;

function waitForLine(lines, pattern) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(fail, 10_000);
    function finish() {
      clearTimeout(timer);
      lines.off("line", read);
      lines.off("close", fail);
    }
    function fail() {
      finish();
      reject(new Error("Bun matrix authority stopped or timed out"));
    }
    function read(line) {
      if (!pattern.test(line)) return;
      finish();
      resolve(line);
    }
    lines.on("line", read);
    lines.once("close", fail);
  });
}

async function stop(proc) {
  if (!proc?.pid || proc.exitCode !== null || proc.signalCode !== null) return;
  const done = once(proc, "exit");
  proc.kill("SIGTERM");
  await done;
}

export async function startRustMatrix() {
  if (!existsSync(RUST_BIN)) return null;
  const home = mkdtempSync(path.join(tmpdir(), "mso-matrix-auth-"));
  const filesRoot = linux ? path.join(home, "files") : "/home/demo";
  const files = listRoute(filesRoot);
  const env = {
    PATH: process.env.PATH, HOME: home, NODE_ENV: "production",
    ...(linux ? { OS_FS_READ_ROOTS: filesRoot } : {}),
    OS_DEVICE_STORE: path.join(home, ".mso", "auth-devices.json"),
    OS_SESSION_SECRET: randomBytes(32).toString("hex"),
  };
  const password = randomBytes(32).toString("hex");
  const ownerId = randomUUID();
  const viewerId = randomUUID();
  let bun, rust;
  async function close() {
    await stop(rust?.proc);
    await stop(bun);
    rmSync(home, { recursive: true, force: true });
  }
  try {
    if (linux) {
      mkdirSync(path.join(filesRoot, "projects"), { recursive: true, mode: 0o700 });
      writeFileSync(path.join(filesRoot, "notes.txt"), "matrix notes\n", { mode: 0o600 });
      writeFileSync(path.join(filesRoot, "projects", "app.ts"), "export {};\n", { mode: 0o600 });
    }
    writeFileSync(path.join(home, "session.env"), "", { mode: 0o600 });
    bun = spawn("bun", ["--no-env-file", "--no-install", authority], {
      cwd: root, stdio: ["pipe", "pipe", "inherit"],
      env: { ...env, MATRIX_OWNER: ownerId, MATRIX_VIEWER: viewerId, OS_LOGIN_PASSWORD: password },
    });
    const lines = createInterface({ input: bun.stdout });
    const probes = [];
    lines.on("line", line => {
      if (/^PROBE \d{3}$/.test(line)) probes.push(Number(line.slice(6)));
    });
    bun.on("error", () => lines.close());
    const ready = await waitForLine(lines, /^READY http:\/\/127\.0\.0\.1:\d+$/);
    rust = await startRustHost(ready.slice(6), env);
    const origin = rust.origin;
    async function run(browser) {
      const owner = await browser.newContext();
      const viewer = await browser.newContext();
      const checks = {};
      async function check(ctx, name, route, expected, data) {
        const res = await ctx.request.fetch(origin + route, {
          method: data ? "POST" : "GET", data, maxRedirects: 0,
          headers: { Origin: origin, "Sec-Fetch-Site": "same-origin" },
        });
        assert.equal(res.status(), expected, name);
        checks[name] = res.status();
        if (linux && expected === 200 && route === files) {
          assert.equal(res.headers()["x-mso-native-handler"], "fs_files");
          assert.match(res.headers()["cache-control"], /no-store/);
          assert.equal((await res.json()).path, filesRoot);
        }
        if (linux && expected === 200 && route === stats) {
          assert.equal(res.headers()["x-mso-native-handler"], "sys_metrics");
          assert.match(res.headers()["cache-control"], /no-store/);
        }
        return res;
      }
      async function identity(ctx, name, role, id) {
        const res = await check(ctx, name, "/api/auth/me", 200);
        if (linux) assert.equal(res.headers()["x-mso-native-handler"], "session");
        const me = await res.json();
        assert.equal(me.authenticated, !!role, name);
        assert.ok(me.role === role && me.deviceId === id, name);
        checks[name] = { status: res.status(), authenticated: me.authenticated, role: me.role };
      }
      const sessionCookie = async ctx => (await ctx.cookies()).find(c => c.name === "session" && c.httpOnly);
      const login = (ctx, name, deviceId, status) =>
        check(ctx, name, "/api/auth/login", status, { password, deviceId, deviceLabel: "Matrix" });
      try {
        assert.equal((await owner.cookies()).length, 0);
        await identity(owner, "anonymous", null, null);
        await check(owner, "noCookieStats", stats, 401);
        await check(owner, "noCookieFiles", files, 401);
        await check(owner, "noCookieDevices", devices, 403);
        await login(owner, "ownerLogin", ownerId, 200);
        await identity(owner, "owner", "owner", ownerId);
        await check(owner, "ownerStats", stats, 200);
        await check(owner, "ownerFiles", files, 200);
        if (linux) {
          const denied = await check(owner, "ownerOutsideRoot", listRoute(home), 400);
          assert.equal(denied.headers()["x-mso-native-handler"], "fs_files");
          assert.equal((await denied.json()).error, "Path outside readable roots");
        }
        await check(owner, "ownerDevices", devices, 200);
        const pending = await login(viewer, "viewerPending", viewerId, 403);
        assert.equal((await pending.json()).error, "device_pending");
        await check(viewer, "pendingStats", stats, 401);
        await check(owner, "approveViewer", devices, 200, { action: "approve", deviceId: viewerId, role: "viewer" });
        await login(viewer, "viewerLogin", viewerId, 200);
        await identity(viewer, "viewer", "viewer", viewerId);
        await check(viewer, "viewerStats", stats, 200);
        await check(viewer, "viewerFiles", files, 200);
        await check(viewer, "viewerDevices", devices, 403);
        const session = await sessionCookie(viewer);
        assert.ok(session, "viewer must have an HttpOnly session");
        const revoked = waitForLine(lines, /^REVOKED$/);
        bun.stdin.write("revoke-viewer\n");
        await revoked;
        await identity(viewer, "revoked", null, null);
        assert.ok((await sessionCookie(viewer))?.value === session.value, "recheck the same cookie after revocation");
        await check(viewer, "revokedStats", stats, 401);
        await check(viewer, "revokedFiles", files, 401);
        await check(viewer, "revokedDevices", devices, 403);

        assert.equal((await sessionCookie(owner))?.sameSite, "Strict");
        const beforeBrowser = probes.length;
        if (linux) assert.deepEqual(probes, [204, 204, 401], "owner, viewer, then revoked native probes");
        const links = await runDeepLinkSuite(browser, origin, "rust-host", null, await owner.storageState(), filesRoot);
        const browserProbes = probes.slice(beforeBrowser);
        if (linux) {
          assert.ok(browserProbes.length > 0 && browserProbes.every(s => s === 204), "authorize every browser probe");
        }
        return { ...links, checks, nativeProbes: probes.slice(0, beforeBrowser), browserProbes };
      } finally {
        await owner.close();
        await viewer.close();
      }
    }
    return { origin, run, close };
  } catch (err) {
    await close();
    throw err;
  }
}
