import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pinSecurityStorePath } from "@/lib/security-store-path";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { readBoundedRegularFile } from "./bounded-read";
import { hasMarketFiles, marketProjection, type Installation, type ListedSkill } from "./skill-market-revision";
import type { SkillMarketSnapshot } from "@/lib/contracts/skill-market";

const runFile = promisify(execFile);
const installRoot = () => path.resolve(process.env.MSO_SKILL_INSTALL_ROOT || path.join(os.homedir(), ".mso", "skills"));
const idPattern = /^[a-z][a-z0-9-]{0,63}$/;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const staleMessage = "Skill revision changed; refresh before retrying";

type CatalogEntry = {
  id: string;
  title: string;
  description: string;
  file: string;
  sha256: string;
  sourceRef: string;
  sourceVersion: string;
  security: string;
};

type MarketCapture = {
  snapshot: SkillMarketSnapshot;
  catalogDigest: string;
  entriesById: Map<string, CatalogEntry>;
  installationsById: Map<string, Installation | null>;
};

/** Fixed repository-owned program and argv: no manifest can supply executable code. */
async function marketCommand(args: string[]) {
  const { stdout } = await runFile(process.execPath, [path.join(process.cwd(), "scripts/skill-market.mjs"), ...args], {
    cwd: process.cwd(), encoding: "utf8", timeout: 12_000, maxBuffer: 512 * 1024,
    env: { NODE_ENV: process.env.NODE_ENV, HOME: os.homedir(), PATH: process.env.PATH, MSO_SKILL_INSTALL_ROOT: installRoot() },
  });
  return stdout;
}

function marketErrorText(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const value = error as { stderr?: unknown; stdout?: unknown; message?: unknown };
  return [value.stderr, value.stdout, value.message].filter((part): part is string => typeof part === "string").join("\n");
}

function parseCatalog(raw: string): { version: number; skills: CatalogEntry[] } {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("Invalid skill market catalog"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid skill market catalog");
  const catalog = parsed as Record<string, unknown>;
  if (typeof catalog.version !== "number" || !Number.isFinite(catalog.version)) throw new Error("Invalid skill market catalog");
  if (!Array.isArray(catalog.skills) || catalog.skills.length > 200) throw new Error("Invalid skill market catalog");
  const fields = ["title", "description", "sourceVersion", "sourceRef", "security", "sha256", "file"] as const;
  const seen = new Set<string>();
  const skills = catalog.skills.map((item): CatalogEntry => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid skill market catalog");
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== "string" || !idPattern.test(entry.id) || seen.has(entry.id)) throw new Error("Invalid skill market catalog");
    seen.add(entry.id);
    for (const field of fields) if (typeof entry[field] !== "string") throw new Error("Invalid skill market catalog");
    return {
      id: entry.id,
      title: entry.title as string,
      description: entry.description as string,
      file: entry.file as string,
      sha256: entry.sha256 as string,
      sourceRef: entry.sourceRef as string,
      sourceVersion: entry.sourceVersion as string,
      security: entry.security as string,
    };
  });
  return { version: catalog.version, skills };
}

function parseMarker(installation: Installation | null | undefined): Record<string, unknown> | null {
  if (!installation?.raw) return null;
  try {
    const marker = JSON.parse(installation.raw) as unknown;
    return marker && typeof marker === "object" && !Array.isArray(marker) ? marker as Record<string, unknown> : null;
  } catch { return null; }
}

async function readInstallation(id: string, root: string): Promise<Installation | null> {
  const target = path.join(root, id);
  const stat = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  if (!stat) return null;
  const { ino, mtimeMs, mode } = stat;
  if (!stat.isDirectory() || stat.isSymbolicLink()) return { ino, mtimeMs, mode };
  const names = await fs.readdir(target);
  if (!hasMarketFiles(names)) return { ino, mtimeMs, mode, names };
  const body = await readBoundedRegularFile(path.join(target, "SKILL.md"), 256 * 1024, root);
  const raw = await readBoundedRegularFile(path.join(target, ".mso-market.json"), 64 * 1024, root);
  return { ino, mtimeMs, mode, names, body, raw };
}

// Matches scripts/skill-market.mjs installedState() using the same installation capture.
function listedState(entry: CatalogEntry, installation: Installation | null): ListedSkill["state"] {
  if (!installation) return "not-installed";
  if (!installation.names || !hasMarketFiles(installation.names)) return "conflict";
  if (!installation.body) return "conflict";
  return sha(installation.body) === entry.sha256 ? "installed" : "modified";
}

async function readMarketSnapshot(): Promise<MarketCapture> {
  const root = installRoot();
  // Pins/validates every ancestor; hostile symlink roots fail before the catalog or CLI reads them.
  const pin = await pinSecurityStorePath(path.join(root, ".market-state"));
  try {
    const catalogDir = path.join(process.cwd(), "skill-market");
    const catalogRaw = await readBoundedRegularFile(path.join(catalogDir, "catalog.json"), 512 * 1024, catalogDir);
    if (!catalogRaw) throw new Error("Reviewed skill catalog unavailable");
    const catalog = parseCatalog(catalogRaw);
    const project = marketProjection(catalogRaw);
    const captures = await Promise.all(catalog.skills.map(async entry => {
      const installation = await readInstallation(entry.id, root);
      const listed: ListedSkill = {
        id: entry.id,
        title: entry.title,
        description: entry.description,
        version: entry.sourceVersion,
        source: entry.sourceRef,
        security: entry.security,
        state: listedState(entry, installation),
      };
      return { entry, installation, row: project(listed, installation) };
    }));
    const entriesById = new Map<string, CatalogEntry>();
    const installationsById = new Map<string, Installation | null>();
    for (const { entry, installation } of captures) {
      entriesById.set(entry.id, entry);
      installationsById.set(entry.id, installation);
    }
    return {
      snapshot: { catalogVersion: catalog.version, root, skills: captures.map(item => item.row) },
      catalogDigest: sha(catalogRaw),
      entriesById,
      installationsById,
    };
  } finally { await pin.directory.close(); }
}

export async function listSkillMarket(): Promise<SkillMarketSnapshot> {
  return (await readMarketSnapshot()).snapshot;
}

export async function manageSkillMarket(input: { action: "install" | "remove"; id: string; revision: string }) {
  if (!idPattern.test(input.id) || !["install", "remove"].includes(input.action) || !/^[a-f0-9]{64}$/.test(input.revision)) throw new Error("Inspect the skill before changing its installation");
  return withSecurityStoreLock(path.join(installRoot(), ".market-state"), async () => {
    const root = installRoot();
    const before = await readMarketSnapshot(), row = before.snapshot.skills.find(item => item.id === input.id);
    if (!row || row.revision !== input.revision) throw new Error(staleMessage);
    if (!(input.action === "install" ? row.canInstall : row.canRemove)) throw new Error("Refusing to replace or remove modified, unmanaged, or unsafe skill files");
    const entry = before.entriesById.get(input.id);
    if (!entry) throw new Error(staleMessage);
    const args = [input.action, input.id, "-y", "--expect-catalog-sha256", before.catalogDigest];
    if (input.action === "install") {
      args.push("--expect-sha256", entry.sha256, "--expect-version", entry.sourceVersion);
      if (row.state === "update-available") args.push("--force");
    } else {
      const marker = parseMarker(before.installationsById.get(input.id));
      if (typeof marker?.sha256 === "string" && /^[a-f0-9]{64}$/.test(marker.sha256)) {
        args.push("--expect-marker-sha256", marker.sha256);
      } else {
        throw new Error(staleMessage);
      }
    }
    try {
      await marketCommand(args);
    } catch (error) {
      if (marketErrorText(error).includes("Skill revision changed")) throw new Error(staleMessage);
      throw error;
    }
    const after = await readMarketSnapshot(), changed = after.snapshot.skills.find(item => item.id === input.id);
    if (input.action === "install") {
      const installation = await readInstallation(input.id, root);
      const marker = parseMarker(installation);
      const bodyMatches = typeof installation?.body === "string" && installation.body.length > 0 && sha(installation.body) === entry.sha256;
      const markerMatches = marker?.id === input.id && marker.sha256 === entry.sha256 && marker.sourceVersion === entry.sourceVersion;
      if (!bodyMatches || !markerMatches) throw new Error("Skill postcondition failed; refresh installation state");
      if (after.catalogDigest === before.catalogDigest && changed?.state !== "installed") throw new Error("Skill postcondition failed; refresh installation state");
    } else if (changed?.state !== "not-installed") throw new Error("Skill postcondition failed; refresh installation state");
    return after.snapshot;
  });
}
