// Shared by the shadow comparisons of the Rust port (docs/RUST-PORT.md): requests, and
// sessions for the synthetic home that mso-fixture-home writes. No real secret is involved.
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { connect } from "node:net";
import path from "node:path";

export const SECRET = "fixture-session-secret-for-the-shadow-comparison";
export const device = (n) => `f1c70000-0000-4000-8000-00000000000${n}`;
export function session(overrides = {}, secret = SECRET) {
  const now = Date.now();
  const payload = Buffer.from(JSON.stringify({
    issued_at: now - 1000, expires_at: now + 3_600_000, device_id: device(1),
    cookie_scope: "host", cookie_epoch: "fixture-epoch-0000", ...overrides,
  })).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`;
}

/** Synthetic status requests and the expected handling of ambiguous cookies. */
export function statusCases() {
  const signed = value => ({ Cookie: `__Host-session=${value}` });
  const viewer = signed(session({ device_id: device(3) }));
  const other = session({}, SECRET + "-other");
  return [
    ["anonymous", {}, 401],
    ["revoked", signed(session({ device_id: device(4) })), 401],
    ["expired", signed(session({ expires_at: 1 })), 401],
    ["owner", signed(session()), 200],
    ["operator", signed(session({ device_id: device(2) })), 200],
    ["viewer", viewer, 200],
    ["slash", viewer, 200, "/"],
    ["private", { ...viewer, "X-Forwarded-Host": "DEMO.TS.NET", "X-Forwarded-For": "192.0.2.3" }, 200, "?verbose=1"],
    ["tailnet", { ...viewer, "X-Forwarded-Host": "demo-tailnet:443" }, 200],
    ["proxy IP", { ...viewer, "X-Forwarded-For": "192.0.2.3" }, 200],
    ["proxy TLS", { ...viewer, "X-Forwarded-Proto": "https" }, 200],
    ["HEAD", viewer, 200, "", "HEAD"],
    ["method", { "Sec-Fetch-Site": "same-origin" }, 405, "", "POST"],
    ["cross-site", { "Sec-Fetch-Site": "cross-site" }, 403, "", "POST"],
    ["unverified", signed(other), 401, "/?fresh=1", "GET", "bun"],
    ["second cookie", { Cookie: `__Host-session=${other}; session=${session()}`, "X-Forwarded-Proto": "https" }, 200, "", "GET", "bun"],
    ["forged approval", { "X-MSO-Native-Authorized": "/api/status" }, 401],
    ["anonymous HEAD", {}, 401, "", "HEAD"],
    ["different host", { ...viewer, Host: "other.example.com", "X-Forwarded-Host": "mso.example.com" }, 200, "", "GET", "bun"],
  ];
}

export const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer().once("error", reject);
  probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

export function send(port, target, { method = "GET", headers = {}, body, encoding = "utf8" } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: target, method, headers: { Host: "mso.example.com", ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString(encoding) }));
    });
    req.setTimeout(8000, () => req.destroy(new Error(`timeout: ${method} ${target}`)));
    req.once("error", reject);
    req.end(body);
  });
}

/** The host has always sent a body with its 405 to HEAD, which node:http refuses to parse. */
export function sendHead(port, target, { headers }) {
  return new Promise((resolve, reject) => {
    const lines = Object.entries({ Host: "mso.example.com", Connection: "close", ...headers }).map(([name, value]) => `${name}: ${value}\r\n`);
    const socket = connect(port, "127.0.0.1", () => socket.write(`HEAD ${target} HTTP/1.1\r\n${lines.join("")}\r\n`));
    const chunks = [];
    socket.setTimeout(8000, () => socket.destroy(new Error(`timeout: HEAD ${target}`)));
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.once("error", reject);
    socket.once("end", () => {
      const [head, body] = Buffer.concat(chunks).toString("utf8").split("\r\n\r\n");
      const [status, ...rest] = head.split("\r\n");
      const parsed = Object.fromEntries(rest.map((line) => [line.slice(0, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]));
      resolve({ status: Number(status.split(" ")[1]), headers: parsed, body });
    });
  });
}

export async function ready(port, target) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try { if ((await send(port, target)).status === 200) return; } catch { /* not listening yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`nothing answered ${target} on ${port}`);
}

// Date differs by definition and the handler header names the runtime that answered.
export const comparable = ({ status, headers, body }) => {
  const { date, "x-mso-native-handler": handler, ...rest } = headers;
  return JSON.stringify({ status, headers: Object.fromEntries(Object.entries(rest).sort()), body });
};

/** The part of each text around the first difference. */
export function around(one, other) {
  let at = 0;
  while (at < one.length && one[at] === other[at]) at += 1;
  return [one, other].map((text) => `…${text.slice(Math.max(0, at - 80), at + 200)}`);
}

/** Bun scans two folders at a time, so three requests that all end there go one by one. */
export async function inTurn(from, run, wait) {
  if (!wait) return Promise.all(from.map(run));
  const replies = [];
  for (const port of from) replies.push(await run(port));
  return replies;
}

/** Values that are hard to get right in `ps`: odd names, a nice level, a zombie, over 100% CPU. */
export function startOddProcesses(home, start) {
  const file = path.join(home, "odd.py");
  writeFileSync(file, `import ctypes, hashlib, os, sys, threading, time
ctypes.CDLL(None).prctl(15, sys.argv[1].encode(), 0, 0, 0)
end = time.time() + 600
def burn():
    block = b"x" * 20_000_000
    while time.time() < end: hashlib.sha256(block).digest()
if sys.argv[2] == "zombie" and os.fork() == 0: os._exit(0)
for _ in range(int(sys.argv[3])): threading.Thread(target=burn, daemon=True).start()
time.sleep(600)
`);
  for (const [name, threads] of [["a  b (x) ", 3], ["quote\"back\\", 2], ["héllo", 1], ["ctl\tx", 1], ["zombie parent xx", 1]]) {
    start("nice", ["-n", "5", "python3", "-W", "ignore", file, name, name.startsWith("zombie") ? "zombie" : "plain", String(threads)]);
  }
}
