#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const market = path.join(repo, "skill-market");
const STALE_MESSAGE = "Skill revision changed; refresh before retrying";
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
function readRegularFile(file, maxBytes = 1024 * 1024) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) throw new Error(`invalid regular file: ${file}`);
    return fs.readFileSync(fd);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
const root = path.resolve(process.env.MSO_SKILL_INSTALL_ROOT || path.join(os.homedir(), ".mso", "skills"));
const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");
const fail = (message) => { console.error(`mso skills: ${message}`); process.exitCode = 1; };
let catalog;

function parseOptions(rawArgs) {
  const options = {
    yes: false, force: false, json: false, ids: [],
    expectCatalogSha256: null, expectSha256: null, expectVersion: null, expectMarkerSha256: null,
  };
  const valueAfter = (index, flag) => {
    const value = rawArgs[index + 1];
    if (typeof value !== "string" || value.length === 0) throw new Error(`${flag} requires a value`);
    return value;
  };
  const shaValue = (index, flag) => {
    const value = valueAfter(index, flag);
    if (!SHA256_PATTERN.test(value)) throw new Error(`${flag} expects a 64-character hex sha256`);
    return value;
  };
  for (let index = 0; index < rawArgs.length; index++) {
    const arg = rawArgs[index];
    if (arg === "-y" || arg === "--yes") options.yes = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--expect-catalog-sha256") { options.expectCatalogSha256 = shaValue(index, arg); index++; }
    else if (arg === "--expect-sha256") { options.expectSha256 = shaValue(index, arg); index++; }
    else if (arg === "--expect-marker-sha256") { options.expectMarkerSha256 = shaValue(index, arg); index++; }
    else if (arg === "--expect-version") { options.expectVersion = valueAfter(index, arg); index++; }
    else if (arg.startsWith("--")) throw new Error(`unknown option: ${arg}`);
    else options.ids.push(arg);
  }
  return options;
}

const staleError = () => new Error(STALE_MESSAGE);

function findEntry(id, pinned = false) {
  const entry = catalog.skills.find((row) => row.id === id);
  if (!entry) throw pinned ? staleError() : new Error(`unknown market skill "${id}"; run: mso skills available`);
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(entry.id)) throw pinned ? staleError() : new Error(`invalid catalog id: ${entry.id}`);
  return entry;
}

function safeEntry(id, pinned = false) {
  const entry = findEntry(id, pinned);
  const file = path.resolve(market, entry.file);
  if (!file.startsWith(`${market}${path.sep}`)) throw pinned ? staleError() : new Error(`catalog path escapes market: ${entry.file}`);
  let body;
  try { body = readRegularFile(file, 256 * 1024); }
  catch { throw pinned ? staleError() : new Error(`${entry.id}: SKILL.md must be a non-empty regular file <= 256 KiB`); }
  if (sha(body) !== entry.sha256) throw pinned ? staleError() : new Error(`${entry.id}: catalog hash mismatch; repository review is stale`);
  const text = body.toString("utf8");
  const match = text.match(/^---\s*\n[\s\S]*?^name:\s*["']?([^\n"']+)["']?\s*$[\s\S]*?^---\s*$/m);
  if (!match || match[1].trim() !== entry.id) throw pinned ? staleError() : new Error(`${entry.id}: SKILL.md frontmatter name does not match catalog id`);
  return { entry, file, body };
}

function ensureRoot() {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`install root is not a real directory: ${root}`);
}

function installedState(entry) {
  const dir = path.join(root, entry.id);
  let st;
  try { st = fs.lstatSync(dir); }
  catch (error) { if (error?.code === "ENOENT") return "not-installed"; throw error; }
  if (!st.isDirectory() || st.isSymbolicLink()) return "conflict";
  try { return sha(readRegularFile(path.join(dir, "SKILL.md"), 256 * 1024)) === entry.sha256 ? "installed" : "modified"; }
  catch { return "conflict"; }
}

async function confirm(question, yes) {
  if (yes) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
  rl.close();
  return answer === "y" || answer === "yes";
}

async function installOne(id, options) {
  const { yes, force, expectCatalogSha256, expectSha256, expectVersion } = options;
  const pinned = expectCatalogSha256 !== null || expectSha256 !== null || expectVersion !== null;
  const { entry, body } = safeEntry(id, pinned);
  if (expectSha256 !== null && entry.sha256 !== expectSha256) throw staleError();
  if (expectVersion !== null && entry.sourceVersion !== expectVersion) throw staleError();
  ensureRoot();
  const state = installedState(entry);
  if (state === "installed") { console.log(`${id}: already installed`); return; }
  if ((state === "modified" || state === "conflict") && !force) {
    throw new Error(`${id}: existing local skill would be overwritten; inspect it, then use --force explicitly`);
  }
  if ((state === "modified" || state === "conflict") && !(await confirm(`Replace existing ${id}?`, yes))) {
    throw new Error(`${id}: not replaced`);
  }

  const target = path.join(root, id);
  const unique = `${process.pid}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  const temp = path.join(root, `.mso-market-${id}-${unique}`);
  const backup = path.join(root, `.mso-market-backup-${id}-${unique}`);
  fs.mkdirSync(temp, { mode: 0o700 });
  let movedExisting = false;
  try {
    fs.writeFileSync(path.join(temp, "SKILL.md"), body, { mode: 0o600 });
    fs.writeFileSync(path.join(temp, ".mso-market.json"), JSON.stringify({
      catalogVersion: catalog.version,
      id: entry.id,
      sha256: entry.sha256,
      sourceRef: entry.sourceRef,
      sourceVersion: entry.sourceVersion,
      installedAt: new Date().toISOString(),
    }, null, 2), { mode: 0o600 });
    let targetExists = true;
    try { fs.lstatSync(target); }
    catch (error) { if (error?.code === "ENOENT") targetExists = false; else throw error; }
    if (targetExists) {
      fs.renameSync(target, backup);
      movedExisting = true;
    }
    try {
      fs.renameSync(temp, target);
    } catch (error) {
      if (movedExisting) {
        try {
          fs.renameSync(backup, target);
          movedExisting = false;
        } catch (restoreError) {
          throw new Error(`${id}: update failed and previous installation could not be restored: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`);
        }
      }
      throw error;
    }
    if (movedExisting) {
      fs.rmSync(backup, { recursive: true, force: true });
      movedExisting = false;
    }
  } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw error;
  }
  console.log(`${id}: installed → ${target}`);
}

async function removeOne(id, options) {
  const { yes, expectCatalogSha256, expectMarkerSha256 } = options;
  const entry = findEntry(id, expectCatalogSha256 !== null || expectMarkerSha256 !== null);
  const target = path.join(root, entry.id);
  try { fs.lstatSync(target); }
  catch (error) { if (error?.code === "ENOENT") { console.log(`${id}: not installed`); return; } throw error; }
  const marker = path.join(target, ".mso-market.json");
  let managed;
  try { managed = JSON.parse(readRegularFile(marker, 64 * 1024).toString("utf8")); }
  catch { throw new Error(`${id}: invalid or missing market marker; refusing removal`); }
  if (!managed || typeof managed !== "object" || Array.isArray(managed)) throw new Error(`${id}: invalid or missing market marker; refusing removal`);
  if (managed.id !== id) {
    if (expectMarkerSha256 !== null) throw staleError();
    throw new Error(`${id}: market marker mismatch; refusing removal`);
  }
  if (expectMarkerSha256 !== null && managed.sha256 !== expectMarkerSha256) throw staleError();
  if (!(await confirm(`Remove ${id}?`, yes))) throw new Error(`${id}: not removed (pass -y for non-interactive removal)`);
  fs.rmSync(target, { recursive: true, force: true });
  console.log(`${id}: removed`);
}

function printList(json = false) {
  const rows = catalog.skills.map((entry) => ({
    id: entry.id,
    title: entry.title,
    description: entry.description,
    version: entry.sourceVersion,
    source: entry.sourceRef,
    security: entry.security,
    state: installedState(entry),
  }));
  if (json) return console.log(JSON.stringify({ catalogVersion: catalog.version, root, skills: rows }, null, 2));
  for (const row of rows) console.log(`${row.id.padEnd(12)} ${row.state.padEnd(13)} ${row.security.padEnd(19)} ${row.title} — ${row.description}`);
}

function printInfo(id, options) {
  const pinned = options.expectCatalogSha256 !== null || options.expectSha256 !== null || options.expectVersion !== null;
  const { entry } = safeEntry(id, pinned);
  console.log(JSON.stringify({ ...entry, state: installedState(entry), installRoot: root }, null, 2));
}

try {
  const rawArgs = process.argv.slice(2);
  const command = rawArgs.shift() || "list";
  const options = parseOptions(rawArgs);
  const rawCatalog = readRegularFile(path.join(market, "catalog.json"), 512 * 1024);
  if (options.expectCatalogSha256 !== null && sha(rawCatalog) !== options.expectCatalogSha256) throw staleError();
  catalog = JSON.parse(rawCatalog.toString("utf8"));
  const { ids } = options;
  if (command === "list" || command === "available") printList(options.json);
  else if (command === "info") { if (ids.length !== 1) throw new Error("usage: mso skills info <id>"); printInfo(ids[0], options); }
  else if (command === "install") {
    if (!ids.length) throw new Error("usage: mso skills install <id…> [-y] [--force]");
    for (const id of ids) await installOne(id, options);
  } else if (command === "remove" || command === "rm") {
    if (!ids.length) throw new Error("usage: mso skills remove <id…> [-y]");
    for (const id of ids) await removeOne(id, options);
  } else throw new Error("commands: available | info <id> | install <id…> [-y] [--force] | remove <id…> [-y]");
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
