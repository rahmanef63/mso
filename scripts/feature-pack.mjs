#!/usr/bin/env node
// Standalone CLI for scaffolding, validating, and hot-deploying modular MSO features
// into ~/.mso/features/<id>/ without rebuilding the Svelte UI or restarting mso.service.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const ID_RE = /^[a-z][a-z0-9-]{1,40}$/;
const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/;
const ROLES = new Set(["viewer", "operator", "owner"]);

function featuresRoot() {
  return process.env.MSO_FEATURES_DIR?.trim()
    ? path.resolve(process.env.MSO_FEATURES_DIR.trim())
    : path.join(os.homedir(), ".mso", "features");
}

function usage() {
  console.log([
    "Usage: bun run feature:pack <command> [args]",
    "  init <dir> <id> <title>   Scaffold a standalone modular feature package",
    "  deploy <dir>              Validate, hash, and hot-deploy into ~/.mso/features/<id>",
    "  list                      List installed modular features and active versions",
    "  remove <id>               Uninstall a modular feature package",
  ].join("\n"));
}

const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const MAX_PACKAGE_FILES = 500;
// Mirrors lib/features/package-fs.ts: the server ignores a larger manifest.
const MAX_MANIFEST_BYTES = 64 * 1024;
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);

function isValidRelativeEntry(entry) {
  if (!entry || entry.startsWith("/") || entry.includes("\\") || entry.includes("\0")) return false;
  return entry.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}

const HTML_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value) => value.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);

function sha256(bytes) {
  return `sha256-${createHash("sha256").update(bytes).digest("hex")}`;
}

function hashDistFiles(distDir) {
  const entries = [];
  const walk = (dir, prefix) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) {
        throw new Error(`symlinks are not allowed in dist/: ${prefix ? `${prefix}/${item.name}` : item.name}`);
      }
      const rel = prefix ? `${prefix}/${item.name}` : item.name;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        walk(full, rel);
        continue;
      }
      if (!item.isFile()) {
        throw new Error(`non-regular file in dist/: ${rel}`);
      }
      if (entries.length >= MAX_PACKAGE_FILES) {
        throw new Error(`package exceeds ${MAX_PACKAGE_FILES} file limit`);
      }
      if (RESERVED_NAMES.has(rel) || !isValidRelativeEntry(rel)) throw new Error(`unsupported file name in dist/: ${rel}`);
      const bytes = readFileSync(full);
      if (bytes.length > MAX_ASSET_BYTES) {
        throw new Error(`dist/${rel} exceeds ${MAX_ASSET_BYTES} byte limit`);
      }
      entries.push([rel, sha256(bytes)]);
    }
  };
  walk(distDir, "");
  entries.sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries);
}

function cmdInit(dir, id, title) {
  if (!dir || !id || !title || !ID_RE.test(id)) {
    console.error("init requires <dir> <lowercase-id> <title>");
    process.exit(2);
  }
  const target = path.resolve(dir);
  for (const existing of ["manifest.json", path.join("dist", "index.html")]) {
    if (existsSync(path.join(target, existing))) throw new Error(`${target} already contains ${existing}; choose an empty directory`);
  }
  mkdirSync(path.join(target, "dist"), { recursive: true });
  const heading = escapeHtml(title);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${heading}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; padding: 20px; background: #0f172a; color: #e2e8f0; }
    .card { max-width: 640px; border: 1px solid #334155; border-radius: 12px; padding: 16px; background: #1e293b; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${heading}</h1>
    <p>Independent modular MSO feature (${id}). Update dist/ and re-run deploy without rebuilding MSO core.</p>
  </div>
</body>
</html>
`;
  writeFileSync(path.join(target, "dist", "index.html"), html);
  const manifest = {
    schemaVersion: 1,
    id,
    version: "0.1.0",
    title,
    description: "Standalone modular MSO feature package",
    minRole: "owner",
    entry: "index.html",
    defaultSize: { w: 920, h: 620 },
  };
  writeFileSync(path.join(target, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Scaffolded modular feature '${id}' at ${target}`);
}

function cmdDeploy(dir) {
  if (!dir) { console.error("deploy requires <dir>"); process.exit(2); }
  const src = path.resolve(dir);
  const manifestPath = path.join(src, "manifest.json");
  const distDir = path.join(src, "dist");
  if (!existsSync(manifestPath) || !existsSync(distDir)) {
    console.error("Package must contain manifest.json and dist/");
    process.exit(1);
  }
  const raw = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!ID_RE.test(String(raw.id ?? ""))) throw new Error("manifest.id must match ^[a-z][a-z0-9-]{1,40}$");
  if (!SEMVER_RE.test(String(raw.version ?? ""))) throw new Error("manifest.version must be valid semver");
  if (typeof raw.title !== "string" || !raw.title.trim() || raw.title.length > 60) throw new Error("manifest.title must be 1 to 60 characters");
  const minRole = raw.minRole ?? "owner";
  if (!ROLES.has(minRole)) throw new Error("manifest.minRole must be viewer, operator, or owner");
  const entry = String(raw.entry ?? "index.html");
  if (!isValidRelativeEntry(entry)) throw new Error("invalid manifest.entry");
  const entryFile = path.join(distDir, entry);
  if (!existsSync(entryFile)) throw new Error(`missing entry file dist/${entry}`);
  const files = hashDistFiles(distDir);
  const entryDigest = files[entry];
  if (!entryDigest) throw new Error(`missing entry digest for dist/${entry}`);

  const manifest = {
    ...raw,
    schemaVersion: 1,
    minRole,
    entry,
    integrity: entryDigest,
    files,
    updatedAt: new Date().toISOString(),
  };

  const body = `${JSON.stringify(manifest, null, 2)}\n`;
  if (Buffer.byteLength(body) > MAX_MANIFEST_BYTES) {
    throw new Error(`manifest.json would exceed ${MAX_MANIFEST_BYTES} bytes with ${Object.keys(files).length} file hashes; use fewer files or shorter paths`);
  }

  const root = featuresRoot();
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const target = path.join(root, manifest.id);
  const staging = path.join(root, `.staging-${manifest.id}-${Date.now()}`);
  const backup = path.join(root, `.previous-${manifest.id}-${Date.now()}`);
  let replaced = false;
  try {
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    cpSync(distDir, path.join(staging, "dist"), { recursive: true, dereference: false });
    writeFileSync(path.join(staging, "manifest.json"), body, { mode: 0o600 });
    if (existsSync(target)) { renameSync(target, backup); replaced = true; }
    renameSync(staging, target);
  } catch (error) {
    if (replaced && !existsSync(target)) renameSync(backup, target);
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
  console.log(`Deployed modular feature '${manifest.id}@${manifest.version}' -> ${target} (no MSO rebuild or restart needed)`);
}

function cmdList() {
  const root = featuresRoot();
  if (!existsSync(root)) { console.log("No modular features installed."); return; }
  const rows = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
    const mp = path.join(root, entry.name, "manifest.json");
    if (!existsSync(mp)) continue;
    try {
      const m = JSON.parse(readFileSync(mp, "utf8"));
      rows.push(`${m.id}@${m.version}  role=${m.minRole}  title="${m.title}"  updated=${m.updatedAt}`);
    } catch { /* skip malformed */ }
  }
  console.log(rows.length ? rows.join("\n") : "No modular features installed.");
}

function cmdRemove(id) {
  if (!id || !ID_RE.test(id)) { console.error("remove requires a valid <id>"); process.exit(2); }
  const target = path.join(featuresRoot(), id);
  if (!existsSync(target)) { console.error(`Feature '${id}' is not installed.`); process.exit(1); }
  rmSync(target, { recursive: true, force: true });
  console.log(`Removed modular feature '${id}'.`);
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === "init") cmdInit(rest[0], rest[1], rest[2]);
  else if (cmd === "deploy") cmdDeploy(rest[0]);
  else if (cmd === "list") cmdList();
  else if (cmd === "remove") cmdRemove(rest[0]);
  else { usage(); process.exitCode = cmd ? 2 : 0; }
} catch (error) {
  console.error(`feature:pack: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
