// Node-only PTY host. The Bun server cannot keep node-pty alive (the helper
// is SIGHUP'd before the shell prints), so this process owns every session.
// The parent speaks NDJSON on stdin. Stdout is protocol only.
import { createInterface } from "node:readline";
import { spawn } from "node-pty";

const sessions = new Map();

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function clamp(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(2, Math.min(500, Math.round(n)));
}

function envOf(raw) {
  const env = {};
  if (!raw || typeof raw !== "object") return env;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") env[key] = value;
  }
  return env;
}

function open(msg) {
  if (typeof msg.id !== "string" || typeof msg.shell !== "string" || !Array.isArray(msg.args)) {
    send({ ev: "error", id: msg.id, message: "invalid open" });
    return;
  }
  const pty = spawn(msg.shell, msg.args.filter((arg) => typeof arg === "string"), {
    name: typeof msg.name === "string" ? msg.name : "xterm-256color",
    cols: clamp(msg.cols, 80),
    rows: clamp(msg.rows, 24),
    cwd: typeof msg.cwd === "string" ? msg.cwd : process.cwd(),
    env: envOf(msg.env),
  });
  sessions.set(msg.id, pty);
  pty.onData((data) => {
    send({ ev: "data", id: msg.id, data: Buffer.from(String(data), "utf8").toString("base64") });
  });
  pty.onExit(({ exitCode, signal }) => {
    sessions.delete(msg.id);
    send({ ev: "exit", id: msg.id, exitCode: exitCode ?? 0, signal: signal ?? 0 });
  });
  send({ ev: "opened", id: msg.id, pid: pty.pid });
}

function onLine(line) {
  if (!line || line.length > 8_000_000) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  const id = typeof msg.id === "string" ? msg.id : "";
  try {
    if (msg.op === "open") open(msg);
    else if (msg.op === "write" && typeof msg.data === "string") {
      sessions.get(id)?.write(Buffer.from(msg.data, "base64").toString("utf8"));
    } else if (msg.op === "resize") {
      sessions.get(id)?.resize(clamp(msg.cols, 80), clamp(msg.rows, 24));
    } else if (msg.op === "kill") {
      const pty = sessions.get(id);
      if (!pty) return;
      if (process.platform === "win32" || typeof msg.signal !== "string") pty.kill();
      else pty.kill(msg.signal);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    send({ ev: "error", id, message: message.slice(0, 300) });
  }
}

function shutdown() {
  for (const pty of sessions.values()) {
    try { pty.kill(); } catch { /* already gone */ }
  }
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, terminal: false });
rl.on("line", onLine);
rl.on("close", shutdown);
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
