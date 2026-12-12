#!/usr/bin/env node
// Starts the built Linux Tauri debug binary and records whether a desktop window appears.
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, createWriteStream, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BINARY = process.env.MSO_DESKTOP_BIN
  ?? join(REPO_ROOT, "rust-shell/desktop-tauri/target/debug/mso-desktop-tauri");
const LOG = process.env.MSO_DESKTOP_LOG ?? join(tmpdir(), "mso-desktop-session.log");
const PNG = process.env.MSO_DESKTOP_PNG ?? join(tmpdir(), "mso-desktop-session.png");
const WAIT_MS = Number(process.env.MSO_DESKTOP_WAIT_MS ?? 15_000);
const WIN = /^(0x[0-9a-f]+)\s+"([^"]*)":\s+\("([^"]*)"\s+"([^"]*)"\)\s+(\d+)x(\d+)\+(-?\d+)\+(-?\d+)(?:\s+\+(-?\d+)\+(-?\d+))?/i;

mkdirSync(dirname(LOG), { recursive: true });
const log = createWriteStream(LOG, { flags: "w" });
const note = (line) => {
  log.write(`${line}\n`);
  process.stdout.write(`${line}\n`);
};
const finish = (code) => log.end(() => process.exit(code));
const run = (cmd, args, env, timeout = 8_000) => spawnSync(cmd, args, { encoding: "utf8", env, timeout });
const envFor = (display) => ({ ...process.env, DISPLAY: display });
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

const descendants = (pid, found = new Set()) => {
  const listed = run("ps", ["-o", "pid=", "--ppid", String(pid)]);
  for (const token of (listed.stdout || "").trim().split(/\s+/)) {
    const child = Number(token);
    if (!child || found.has(child)) continue;
    found.add(child);
    descendants(child, found);
  }
  return found;
};

const snapshot = (display) => {
  const tree = run("xwininfo", ["-root", "-tree"], envFor(display));
  const text = `${tree.stdout || ""}${tree.stderr || ""}`;
  const windows = text.split("\n").flatMap((raw) => {
    const match = raw.trim().match(WIN);
    if (!match) return [];
    return [{
      id: match[1], name: match[2], instance: match[3], klass: match[4],
      width: Number(match[5]), height: Number(match[6]),
      x: Number(match[9] ?? match[7]), y: Number(match[10] ?? match[8]),
    }];
  });
  return { text, windows };
};

const windowPid = (display, id) => {
  const prop = run("xprop", ["-id", id, "_NET_WM_PID"], envFor(display));
  return Number(`${prop.stdout || ""}`.match(/_NET_WM_PID\(CARDINAL\)\s*=\s*(\d+)/)?.[1] ?? 0);
};

const ownedWindows = (display, rootPid, baselineIds) => {
  const shot = snapshot(display);
  const pids = descendants(rootPid);
  pids.add(rootPid);
  const owned = shot.windows.flatMap((win) => {
    const named = /mso/i.test(`${win.name} ${win.instance} ${win.klass}`);
    if (!named && baselineIds.has(win.id)) return [];
    const pid = windowPid(display, win.id);
    return pid && pids.has(pid) ? [{ ...win, pid }] : [];
  });
  return { ...shot, owned };
};

const signalPid = async (pid) => {
  if (!alive(pid)) return `${pid} already exited`;
  try { process.kill(pid, "SIGTERM"); } catch (error) { return `${pid} SIGTERM failed: ${error.message}`; }
  for (let i = 0; i < 30 && alive(pid); i += 1) await delay(100);
  if (!alive(pid)) return `${pid} stopped with SIGTERM`;
  try { process.kill(pid, "SIGKILL"); } catch (error) { return `${pid} SIGKILL failed: ${error.message}`; }
  await delay(200);
  return alive(pid) ? `${pid} still alive after SIGKILL` : `${pid} stopped with SIGKILL`;
};

const ensureDisplay = async () => {
  const current = process.env.DISPLAY || "";
  if (current && run("xdpyinfo", ["-display", current], envFor(current)).status === 0) {
    return { display: current, xvfbPid: null };
  }
  note(current ? `DISPLAY ${current} did not answer; starting Xvfb` : "DISPLAY is unset; starting Xvfb");
  for (let number = 40; number < 50; number += 1) {
    const display = `:${number}`;
    if (run("xdpyinfo", ["-display", display], envFor(display)).status === 0) continue;
    const xvfb = spawn("Xvfb", [display, "-screen", "0", "1280x820x24", "-nolisten", "tcp"], {
      stdio: "ignore", detached: true,
    });
    xvfb.unref();
    for (let i = 0; i < 20; i += 1) {
      if (run("xdpyinfo", ["-display", display], envFor(display)).status === 0) return { display, xvfbPid: xvfb.pid };
      await delay(100);
    }
    if (xvfb.pid && alive(xvfb.pid)) process.kill(xvfb.pid, "SIGTERM");
  }
  throw new Error("Xvfb did not become ready");
};

const screenshot = (display, win) => {
  const info = run("xwininfo", ["-root"], envFor(display));
  const rootW = Number((info.stdout || "").match(/Width:\s+(\d+)/)?.[1] ?? 0);
  const rootH = Number((info.stdout || "").match(/Height:\s+(\d+)/)?.[1] ?? 0);
  const x = Math.max(0, win.x);
  const y = Math.max(0, win.y);
  let width = Math.min(win.x + win.width, rootW) - x;
  let height = Math.min(win.y + win.height, rootH) - y;
  width -= width % 2;
  height -= height % 2;
  if (width < 2 || height < 2) return { status: 1, stderr: "window rect is not on screen" };
  return run("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "x11grab", "-draw_mouse", "0",
    "-video_size", `${width}x${height}`, "-i", `${display}.0+${x},${y}`,
    "-frames:v", "1", PNG,
  ], envFor(display), 20_000);
};

note(`binary ${BINARY}`);
try {
  accessSync(BINARY, constants.X_OK);
} catch {
  note("binary is missing or not executable");
  note("RESULT fail");
  finish(1);
  await new Promise(() => {});
}

const { display, xvfbPid } = await ensureDisplay();
note(`display ${display}`);
const baselineIds = new Set(snapshot(display).windows.map((win) => win.id));
note(`baseline windows ${baselineIds.size}`);
const child = spawn(BINARY, [], {
  cwd: dirname(BINARY), env: envFor(display), stdio: ["ignore", "pipe", "pipe"],
});
const pid = child.pid;
note(`pid ${pid ?? "missing"}`);
child.stdout.on("data", (chunk) => log.write(chunk));
child.stderr.on("data", (chunk) => log.write(chunk));
let exitCode = null;
let exitSignal = null;
let spawnError = null;
child.on("exit", (code, signal) => { exitCode = code; exitSignal = signal; });
child.on("error", (error) => { spawnError = error; });

let found = { owned: [], text: "" };
const started = Date.now();
while (Date.now() - started < WAIT_MS) {
  await delay(500);
  if (!pid || spawnError || exitCode !== null || !alive(pid)) break;
  found = ownedWindows(display, pid, baselineIds);
  if (found.owned.some((win) => win.width >= 300 && win.height >= 200)) break;
}
if (pid && !spawnError && exitCode === null && alive(pid)) {
  if (found.owned.some((win) => win.width >= 300 && win.height >= 200)) await delay(3_000);
  found = ownedWindows(display, pid, baselineIds);
}

const stillAlive = Boolean(pid) && !spawnError && exitCode === null && alive(pid);
const desktop = found.owned.filter((win) => win.width >= 300 && win.height >= 200);
note("--- probe ---");
note(`alive ${stillAlive}`);
note(`exit ${exitCode === null ? "none" : exitCode} signal ${exitSignal ?? "none"}`);
if (spawnError) note(`spawn error ${spawnError.message}`);
note(`owned windows ${JSON.stringify(found.owned)}`);
note("xwininfo -root -tree");
note(found.text || "(no xwininfo output)");
const named = run("xdotool", ["search", "--name", "MSO"], envFor(display));
note(`xdotool search --name MSO status ${named.status}`);
note((named.stdout || named.stderr || "").trim() || "(no xdotool output)");
if (stillAlive && desktop.length > 0) {
  const shot = screenshot(display, desktop[0]);
  note(shot.status === 0 ? `screenshot ${PNG}` : `screenshot failed ${shot.stderr || shot.error || ""}`);
} else note("screenshot skipped");

const childPids = pid ? [...descendants(pid)] : [];
note(pid ? await signalPid(pid) : "no pid to stop");
for (const childPid of childPids) if (alive(childPid)) note(await signalPid(childPid));
if (xvfbPid) note(await signalPid(xvfbPid));
note(stillAlive && desktop.length > 0 ? "RESULT pass" : "RESULT fail");
finish(stillAlive && desktop.length > 0 ? 0 : 1);
