import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function canonical(value) {
  try { return fs.realpathSync(value); } catch { return path.resolve(value); }
}

const RUST_HOST = "mso-shell-host";
const DEFAULT_ASSETS = "frontend/svelte/build";

function rustAssets(cwd, argv) {
  let assets = DEFAULT_ASSETS;
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === "--assets") assets = argv[++i];
    else if (["--port", "--api-origin", "--managed-host-template", "--native-fs-root"].includes(argv[i])) i++;
  }
  if (!assets) return null;
  const absolute = path.isAbsolute(assets) ? assets : `${cwd}${path.sep}${assets}`;
  try { return fs.realpathSync.native(absolute); } catch { return canonical(absolute); }
}

function runtimeCommand(comm, cmdline) {
  const text = `${comm} ${cmdline}`.replace(/\0/g, " ");
  return (
    /\bnext-server\b/i.test(text) ||
    /node_modules\/next\/dist\/bin\/next\s+start\b/i.test(text) ||
    /scripts\/server\.mjs(?:\s|$)/i.test(text) ||
    /\b(?:npm|bun|pnpm)\s+run\s+start(?:\s|$)/i.test(text) ||
    /\byarn\s+start(?:\s|$)/i.test(text)
  );
}

function* checkoutRuntimes(root, procRoot, rustOnly) {
  const target = canonical(root);
  const build = canonical(path.join(target, DEFAULT_ASSETS));
  let entries;
  try { entries = fs.readdirSync(procRoot, { withFileTypes: true }); } catch (error) {
    if (rustOnly) throw error;
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    const dir = path.join(procRoot, entry.name);
    let cwd, comm = "", cmdline = "";
    try { comm = fs.readFileSync(path.join(dir, "comm"), "utf8").trim(); } catch { /* optional */ }
    if (rustOnly && comm && comm !== RUST_HOST) continue;
    try { cwd = canonical(fs.readlinkSync(path.join(dir, "cwd"))); } catch (error) {
      if (rustOnly && comm === RUST_HOST && error.code !== "ENOENT") throw error;
      continue;
    }
    if (cwd !== target && comm !== RUST_HOST) continue;
    try { cmdline = fs.readFileSync(path.join(dir, "cmdline"), "utf8"); } catch (error) {
      if (rustOnly) throw error;
    }
    const argv = cmdline.split("\0");
    if (comm === RUST_HOST || path.basename(argv[0]) === RUST_HOST) {
      if (rustAssets(cwd, argv) === build) yield { pid: Number(entry.name), comm: RUST_HOST };
    } else if (!rustOnly && runtimeCommand(comm, cmdline)) {
      yield { pid: Number(entry.name), comm: comm || "next-runtime" };
    }
  }
}

export function findCheckoutRuntime(root, procRoot = "/proc") {
  return checkoutRuntimes(root, procRoot, false).next().value ?? null;
}

// The build guard can stop at the first hit. An update must account for every
// shell serving this checkout, even when Bun appears first in /proc.
export function checkoutRustPids(root, procRoot = "/proc") {
  return Array.from(checkoutRuntimes(root, procRoot, true), ({ pid }) => pid);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const root = process.argv[2] || process.cwd();
  const hit = findCheckoutRuntime(root, process.env.MSO_RUNTIME_PROC_ROOT || "/proc");
  if (!hit) process.exit(1);
  process.stdout.write(`${JSON.stringify(hit)}\n`);
}
