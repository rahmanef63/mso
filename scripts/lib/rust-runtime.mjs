import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkoutRustPids } from "./live-runtime.mjs";

// Only probe a loopback listener whose kernel socket belongs to this checkout's
// host. Never derive a request URL from arbitrary process arguments.
export function rustListeners(root, procRoot = "/proc") {
  const pids = checkoutRustPids(root, procRoot);
  if (!pids.length) return [];
  const ports = new Map();
  const table = fs.readFileSync(path.join(procRoot, "net/tcp"), "utf8");
  for (const row of table.split("\n")) {
    const cols = row.trim().split(/\s+/);
    const local = /^0100007F:([0-9A-F]{4})$/.exec(cols[1]);
    if (local && cols[3] === "0A") ports.set(cols[9], parseInt(local[1], 16));
  }
  return pids.map((pid) => {
    const dir = path.join(procRoot, String(pid));
    const owned = new Set();
    for (const file of fs.readdirSync(path.join(dir, "fd"))) {
      try {
        const socket = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(path.join(dir, "fd", file)));
        if (socket && ports.has(socket[1])) owned.add(ports.get(socket[1]));
      } catch (error) {
        if (error.code !== "ENOENT") throw error; // transient request closed
      }
    }
    if (owned.size !== 1) throw new Error("unverified Rust listener");
    return { exe: path.join(dir, "exe"), port: [...owned][0] };
  });
}

async function nativeSha(port) {
  const response = await new Promise((resolve, reject) => {
    const request = http.get({
      host: "127.0.0.1", port, path: "/healthz", agent: false,
      signal: AbortSignal.timeout(2000), maxHeaderSize: 4096,
    }, resolve);
    request.on("error", reject);
  });
  let body = "";
  for await (const chunk of response) {
    if (body.length + chunk.length > 512) throw new Error("oversize Rust health");
    body += chunk;
  }
  if (response.statusCode !== 200) return null;
  const health = JSON.parse(body);
  return health?.ok === true && health.runtime === "mso-shell-host" ? health.buildSha : null;
}

function image(file) {
  const stat = fs.statSync(file, { bigint: true });
  if (!stat.isFile()) throw new Error("missing Rust image");
  return stat.dev + ":" + stat.ino;
}

export function rustInventory(root, procRoot = "/proc") {
  return rustListeners(root, procRoot).map(({ port }) => port).sort().join(",") || "none";
}

// Match init_update_state in update-state.sh. A failed replacement must
// not turn a missing listener into an apparently healthy standalone install.
function pendingPorts(root) {
  const key = createHash("sha256").update(fs.realpathSync(root)).digest("hex");
  const base = process.env.MSO_UPDATE_STATE_DIR || path.join(os.homedir(), ".mso/private/update-state");
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK, O_DIRECTORY } = fs.constants;
  const descriptors = [];
  try {
    // Pin both private directories before opening the marker. Linux resolves
    // each child relative to its open parent even if the path is renamed.
    let next = base;
    for (const child of [key, "rust-listeners"]) {
      const dir = fs.openSync(next, O_RDONLY | O_NOFOLLOW | O_DIRECTORY);
      descriptors.push(dir);
      const st = fs.fstatSync(dir);
      if (!st.isDirectory() || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o700) throw new Error();
      next = path.join("/proc/self/fd", String(dir), child);
    }
    const fd = fs.openSync(next, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    descriptors.push(fd);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || st.size > 512 || st.uid !== process.getuid() || (st.mode & 0o777) !== 0o600) throw new Error();
    const buffer = Buffer.alloc(513);
    const length = fs.readSync(fd, buffer);
    if (length !== st.size) throw new Error();
    const ports = buffer.toString("utf8", 0, length).trim().split(",");
    if (ports.some((p) => !/^[1-9]\d{0,4}$/.test(p) || Number(p) > 65535)) throw new Error();
    return ports;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  } finally {
    for (const fd of descriptors.reverse()) fs.closeSync(fd);
  }
}

function revision(root) {
  return execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
    cwd: root, encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

export async function rustStatus(root, expected = "none", procRoot = "/proc") {
  try {
    const hosts = rustListeners(root, procRoot);
    const keys = hosts.map(({ port }) => String(port));
    const required = pendingPorts(root);
    if (expected !== "none") required.push(...expected.split(","));
    if (required.some((port) => !keys.includes(port))) return "missing";
    if (!hosts.length) return "standalone";
    const release = path.join(root, "rust-shell/target/release/mso-shell-host");
    const built = image(release);
    // /proc/PID/exe keeps referring to the original inode across a Cargo rename.
    const matches = () => hosts.every(({ exe }) => image(exe) === built);
    if (!matches()) return "different";
    const head = revision(root);
    if (!/^[0-9a-f]{40}$/.test(head)) return "unverified";
    const revisions = await Promise.all(hosts.map(({ port }) => nativeSha(port)));
    if (revisions.some((sha) => sha !== head)) return "stale";
    if (revision(root) !== head || image(release) !== built || !matches()) return "unverified";
    if (rustInventory(root, procRoot) !== keys.sort().join(",")) return "unverified";
    return "matched";
  } catch {
    return "unverified";
  }
}

// Only the post-restore path waits for a supervisor to publish its listener.
// A confirmed artifact or SHA mismatch is terminal. No restart or fallback.
export async function verifyRestoredRust(check, delay = (ms) => new Promise(resolve => setTimeout(resolve, ms))) {
  for (const ms of [0, 200, 400, 800]) {
    if (ms) await delay(ms);
    const state = await check();
    if (state !== "missing" && state !== "unverified") return state;
    if (ms === 800) return state;
  }
}

function recoveryHint(root, state) {
  if (state === "different") {
    try {
      const pid = Number(execFileSync("systemctl", ["--user", "show", "mso-shell-host.service", "-p", "MainPID", "--value"],
        { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] }).trim());
      if (pid > 0 && checkoutRustPids(root).includes(pid)) {
        return "After operator approval, run systemctl --user restart mso-shell-host.service and recheck mso update status.";
      }
    } catch { /* The supervisor is optional. Never print process or unit details. */ }
  }
  return "Check the Rust supervisor and native /healthz, then run mso update status before trusting MCP.";
}

const messages = {
  standalone: "No checkout-owned Rust shell detected. Only the Bun deployment can be verified.",
  matched: "Running Rust shell matches the release artifact and checkout.",
  missing: "A previously active Rust shell listener is missing.",
  different: "Running Rust shell differs from the release artifact.",
  stale: "Native Rust build SHA is missing or differs from the checkout.",
  unverified: "Cannot verify the active Rust shell or its build.",
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  if (process.argv[2] === "--inventory") {
    try {
      const ports = rustInventory(root);
      if (pendingPorts(root).some((port) => !ports.split(",").includes(port))) throw new Error();
      console.log(ports);
    } catch {
      console.error(messages.unverified);
      process.exitCode = 1;
    }
  } else {
    const check = () => rustStatus(root, process.argv[2]);
    const state = process.argv[3] === "--restored" ? await verifyRestoredRust(check) : await check();
    if (state === "standalone" || state === "matched") console.log(messages[state]);
    else {
      console.error(messages[state], recoveryHint(root, state));
      process.exitCode = 1;
    }
  }
}
