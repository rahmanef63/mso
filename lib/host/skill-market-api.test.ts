import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { listSkillMarket, manageSkillMarket } from "./skill-market-api";

const repoRoot = path.resolve(__dirname, "../..");
const SCRIPT = path.join(repoRoot, "scripts/skill-market.mjs");
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
let base = "", root = "";
beforeEach(async () => { base = await fs.mkdtemp(path.join(os.tmpdir(), "mso-market-api-")); root = path.join(base, "skills"); vi.stubEnv("MSO_SKILL_INSTALL_ROOT", root); });
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(base, { recursive: true, force: true }); });
const row = async () => (await listSkillMarket()).skills.find(skill => skill.id === "ponytail")!;
async function install() { const before = await row(); await manageSkillMarket({ action: "install", id: before.id, revision: before.revision }); return row(); }

const sampleBody = (version: string) => `---\nname: sample\n---\nSynthetic sample ${version}.\n`;
function sampleCatalog(body: string, version: string) {
  const sha256 = sha(body);
  const entry = { id: "sample", title: "Sample", description: "Synthetic fixture only.", file: "sample.md", sourceVersion: version, sourceRef: "fixture", security: "clean", sha256 };
  return { entry, raw: JSON.stringify({ version: 1, skills: [entry] }) };
}
async function workspace() {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "mso-market-ws-"));
  const market = path.join(scratch, "skill-market");
  const scripts = path.join(scratch, "scripts");
  await fs.mkdir(market);
  await fs.mkdir(scripts);
  await fs.copyFile(SCRIPT, path.join(scripts, "reference.mjs"));
  return { scratch, market, scripts };
}
async function withScratch<T>(fn: (ws: { scratch: string; market: string; scripts: string }) => Promise<T>) {
  const ws = await workspace();
  const spy = vi.spyOn(process, "cwd").mockReturnValue(ws.scratch);
  try { return await fn(ws); } finally { spy.mockRestore(); await fs.rm(ws.scratch, { recursive: true, force: true }); }
}
async function writeVersion(ws: { market: string }, version: string, body: string) {
  const catalog = sampleCatalog(body, version);
  await fs.writeFile(path.join(ws.market, "catalog.json"), catalog.raw);
  await fs.writeFile(path.join(ws.market, "sample.md"), body);
  return catalog;
}
async function useNormalCli(ws: { scripts: string }) {
  await fs.copyFile(path.join(ws.scripts, "reference.mjs"), path.join(ws.scripts, "skill-market.mjs"));
}
async function writeSwapOnInstallWrapper(ws: { scripts: string }) {
  await fs.writeFile(path.join(ws.scripts, "skill-market.mjs"), `
    import { existsSync, renameSync } from "node:fs";
    if (process.argv[2] === "install" && existsSync("skill-market/next.json")) {
      renameSync("skill-market/next.json", "skill-market/catalog.json");
      if (existsSync("skill-market/sample-v2.md")) renameSync("skill-market/sample-v2.md", "skill-market/sample.md");
    }
    await import("./reference.mjs");
  `);
}
async function writeRenameFailureWrapper(ws: { scripts: string }) {
  await fs.writeFile(path.join(ws.scripts, "skill-market.mjs"), `
    import fs from "node:fs";
    const rename = fs.renameSync;
    let failed = false;
    fs.renameSync = (source, target) => {
      const name = String(source).split("/").pop() ?? "";
      if (!failed && name.startsWith(".mso-market-") && !name.startsWith(".mso-market-backup-")) {
        failed = true;
        const error = new Error("injected rename failure");
        error.code = "EIO";
        throw error;
      }
      return rename(source, target);
    };
    await import("./reference.mjs");
  `);
}
function runCli(ws: { scratch: string; scripts: string }, args: string[]) {
  return execFileSync(process.execPath, [path.join(ws.scripts, "skill-market.mjs"), ...args], {
    cwd: ws.scratch, encoding: "utf8", env: { ...process.env, MSO_SKILL_INSTALL_ROOT: root },
  });
}
function cliFailure(ws: { scratch: string; scripts: string }, args: string[]) {
  try { runCli(ws, args); throw new Error("expected CLI failure"); }
  catch (error) {
    if (error instanceof Error && error.message === "expected CLI failure") throw error;
    return error as Error & { stderr?: string; status?: number };
  }
}

describe("VPS Skills Store lifecycle", () => {
  it("installs and removes real files in the canonical CLI root", async () => {
    expect((await row()).state).toBe("not-installed");
    const current = await install(); expect(current.state).toBe("installed");
    expect(await fs.readFile(path.join(root, "ponytail/SKILL.md"), "utf8")).toContain("name: ponytail");
    expect((await fs.stat(path.join(root, "ponytail/SKILL.md"))).mode & 0o077).toBe(0);
    await manageSkillMarket({ action: "remove", id: current.id, revision: current.revision });
    expect((await row()).state).toBe("not-installed");
    await expect(fs.stat(path.join(root, "ponytail"))).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("returns a single-capture snapshot matching CLI list fields and states", async () => {
    await install();
    await fs.mkdir(path.join(root, "rtk"), { recursive: true });
    await fs.writeFile(path.join(root, "rtk", "notes.txt"), "local");
    const snapshot = await listSkillMarket();
    const cli = JSON.parse(execFileSync(process.execPath, [SCRIPT, "list", "--json"], {
      encoding: "utf8", env: { ...process.env, MSO_SKILL_INSTALL_ROOT: root },
    }));
    expect(snapshot.catalogVersion).toBe(cli.catalogVersion);
    expect(snapshot.root).toBe(cli.root);
    expect(snapshot.skills).toHaveLength(cli.skills.length);
    for (const item of snapshot.skills) {
      const cliRow = cli.skills.find((candidate: { id: string }) => candidate.id === item.id);
      expect(cliRow).toBeTruthy();
      expect({
        id: item.id, title: item.title, description: item.description,
        version: item.version, source: item.source, security: item.security,
      }).toEqual({
        id: cliRow.id, title: cliRow.title, description: cliRow.description,
        version: cliRow.version, source: cliRow.source, security: cliRow.security,
      });
      expect(item.state).toBe(cliRow.state);
    }
    expect(snapshot.skills.find(item => item.id === "ponytail")).toMatchObject({ state: "installed", canInstall: false, canRemove: true });
    expect(snapshot.skills.find(item => item.id === "caveman")).toMatchObject({ state: "not-installed", canInstall: true, canRemove: false });
    expect(snapshot.skills.find(item => item.id === "rtk")).toMatchObject({ state: "conflict", canInstall: false, canRemove: false });
  });
  it("rejects a catalog and content swap between validation and pinned CLI install without writes", async () => {
    await withScratch(async ws => {
      const v1 = await writeVersion(ws, "1", sampleBody("1"));
      const v2 = sampleCatalog(sampleBody("2"), "2");
      await useNormalCli(ws);
      await writeSwapOnInstallWrapper(ws);
      await fs.writeFile(path.join(ws.market, "next.json"), v2.raw);
      await fs.writeFile(path.join(ws.market, "sample-v2.md"), sampleBody("2"));
      const before = await listSkillMarket();
      const initial = before.skills.find(item => item.id === "sample")!;
      expect(initial.revision).toBe(sha(JSON.stringify(["sample", "1", sha(v1.raw), "not-installed", "absent"])));
      await expect(manageSkillMarket({ action: "install", id: "sample", revision: initial.revision }))
        .rejects.toThrow("Skill revision changed; refresh before retrying");
      expect(await fs.readdir(root)).toEqual([]);
      expect(await fs.readFile(path.join(ws.market, "catalog.json"), "utf8")).toBe(v2.raw);
      expect(await fs.readFile(path.join(ws.market, "sample.md"), "utf8")).toBe(sampleBody("2"));
    });
  });
  it("serializes concurrent installs of one revision so exactly one succeeds", async () => {
    const before = await row();
    const attempts = await Promise.allSettled([
      manageSkillMarket({ action: "install", id: before.id, revision: before.revision }),
      manageSkillMarket({ action: "install", id: before.id, revision: before.revision }),
    ]);
    const fulfilled = attempts.filter(item => item.status === "fulfilled");
    const rejected = attempts.filter((item): item is PromiseRejectedResult => item.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason?.message ?? rejected[0].reason)).toContain("Skill revision changed");
    const current = await row();
    expect(current.state).toBe("installed");
    const catalog = JSON.parse(await fs.readFile(path.join(repoRoot, "skill-market/catalog.json"), "utf8"));
    const entry = catalog.skills.find((item: { id: string }) => item.id === before.id);
    const marker = JSON.parse(await fs.readFile(path.join(root, before.id, ".mso-market.json"), "utf8"));
    expect(marker.sha256).toBe(entry.sha256);
    expect(marker.sourceVersion).toBe(entry.sourceVersion);
  });
  it("keeps the previous skill intact when update rename fails and rejects pinned remove drift", async () => {
    await withScratch(async ws => {
      const v1 = await writeVersion(ws, "1", sampleBody("1"));
      await useNormalCli(ws);
      const first = (await listSkillMarket()).skills.find(item => item.id === "sample")!;
      await manageSkillMarket({ action: "install", id: "sample", revision: first.revision });
      expect(await fs.readFile(path.join(root, "sample", "SKILL.md"), "utf8")).toBe(sampleBody("1"));
      const v2 = await writeVersion(ws, "2", sampleBody("2"));
      const update = (await listSkillMarket()).skills.find(item => item.id === "sample")!;
      expect(update.state).toBe("update-available");
      await writeRenameFailureWrapper(ws);
      await expect(manageSkillMarket({ action: "install", id: "sample", revision: update.revision })).rejects.toThrow();
      expect(await fs.readdir(root)).toEqual(["sample"]);
      expect(await fs.readFile(path.join(root, "sample", "SKILL.md"), "utf8")).toBe(sampleBody("1"));
      const oldMarker = JSON.parse(await fs.readFile(path.join(root, "sample", ".mso-market.json"), "utf8"));
      expect(oldMarker.sha256).toBe(v1.entry.sha256);
      expect(oldMarker.sourceVersion).toBe("1");
      await useNormalCli(ws);
      const retry = (await listSkillMarket()).skills.find(item => item.id === "sample")!;
      await manageSkillMarket({ action: "install", id: "sample", revision: retry.revision });
      expect(await fs.readFile(path.join(root, "sample", "SKILL.md"), "utf8")).toBe(sampleBody("2"));
      const newMarker = JSON.parse(await fs.readFile(path.join(root, "sample", ".mso-market.json"), "utf8"));
      expect(newMarker.sha256).toBe(v2.entry.sha256);
      expect(newMarker.sourceVersion).toBe("2");
      const catalogPin = sha(v2.raw);
      const markerPin = v2.entry.sha256;
      let failure = cliFailure(ws, ["remove", "sample", "-y", "--expect-catalog-sha256", "0".repeat(64), "--expect-marker-sha256", markerPin]);
      expect(`${failure.stderr ?? ""}${failure.message}`).toContain("Skill revision changed; refresh before retrying");
      expect(existsSync(path.join(root, "sample"))).toBe(true);
      failure = cliFailure(ws, ["remove", "sample", "-y", "--expect-catalog-sha256", catalogPin, "--expect-marker-sha256", "0".repeat(64)]);
      expect(`${failure.stderr ?? ""}${failure.message}`).toContain("Skill revision changed; refresh before retrying");
      expect(existsSync(path.join(root, "sample"))).toBe(true);
      await fs.writeFile(path.join(ws.market, "sample.md"), "changed after review");
      runCli(ws, ["remove", "sample", "-y", "--expect-catalog-sha256", catalogPin, "--expect-marker-sha256", markerPin]);
      await expect(fs.stat(path.join(root, "sample"))).rejects.toMatchObject({ code: "ENOENT" });
    });
  });
  it("rejects stale revisions", async () => {
    const before = await row(); await install();
    await expect(manageSkillMarket({ action: "remove", id: before.id, revision: before.revision })).rejects.toThrow("revision changed");
  });
  it("preserves edited skill content", async () => {
    await install(); const file = path.join(root, "ponytail/SKILL.md"); await fs.appendFile(file, "\nuser edits\n");
    const current = await row(); expect(current).toMatchObject({ state: "modified", canInstall: false, canRemove: false });
    await expect(manageSkillMarket({ action: "remove", id: current.id, revision: current.revision })).rejects.toThrow("Refusing");
    expect(await fs.readFile(file, "utf8")).toContain("user edits");
  });
  it("preserves additional user files and unmanaged directories", async () => {
    await install(); await fs.writeFile(path.join(root, "ponytail/notes.txt"), "keep me");
    const current = await row(); expect(current.state).toBe("conflict");
    await expect(manageSkillMarket({ action: "remove", id: current.id, revision: current.revision })).rejects.toThrow("Refusing");
    expect(await fs.readFile(path.join(root, "ponytail/notes.txt"), "utf8")).toBe("keep me");
    await fs.unlink(path.join(root, "ponytail/notes.txt")); await fs.unlink(path.join(root, "ponytail/.mso-market.json"));
    expect((await row()).canRemove).toBe(false);
  });
  it("rejects a symlinked install root before invoking the CLI", async () => {
    const outside = path.join(base, "outside"); await fs.mkdir(outside); await fs.symlink(outside, root);
    await expect(listSkillMarket()).rejects.toThrow(); expect(await fs.readdir(outside)).toEqual([]);
  });
  it("will not remove a symlinked target or marker", async () => {
    await listSkillMarket(); const outside = path.join(base, "outside"); await fs.mkdir(outside); await fs.symlink(outside, path.join(root, "ponytail"));
    expect((await row()).canRemove).toBe(false); await fs.unlink(path.join(root, "ponytail"));
    await install(); const marker = path.join(root, "ponytail/.mso-market.json"), copy = path.join(base, "marker.json");
    await fs.rename(marker, copy); await fs.symlink(copy, marker); expect((await row()).canRemove).toBe(false);
  });
  it("updates an unchanged, marker-owned old version without losing unrelated skills", async () => {
    await install(); const dir = path.join(root, "ponytail"), file = path.join(dir, "SKILL.md"), marker = path.join(dir, ".mso-market.json");
    const old = (await fs.readFile(file, "utf8")) + "\nold reviewed version\n"; await fs.writeFile(file, old);
    const provenance = JSON.parse(await fs.readFile(marker, "utf8")); provenance.sha256 = createHash("sha256").update(old).digest("hex");
    await fs.writeFile(marker, JSON.stringify(provenance));
    const current = await row(); expect(current.state).toBe("update-available");
    await manageSkillMarket({ action: "install", id: current.id, revision: current.revision });
    expect((await row()).state).toBe("installed"); expect(await fs.readFile(file, "utf8")).not.toContain("old reviewed version");
  });
  it("is idempotent and rejects malformed or unreviewed inputs", async () => {
    await install();
    const marker = path.join(root, "ponytail/.mso-market.json");
    const beforeMarker = await fs.readFile(marker, "utf8");
    const current = await row();
    await expect(manageSkillMarket({ action: "install", id: current.id, revision: current.revision })).rejects.toThrow("Refusing");
    execFileSync(process.execPath, [SCRIPT, "install", "ponytail", "-y"], { encoding: "utf8", env: { ...process.env, MSO_SKILL_INSTALL_ROOT: root } });
    expect(await fs.readFile(marker, "utf8")).toBe(beforeMarker);
    await expect(manageSkillMarket({ action: "remove", id: "../other", revision: "a".repeat(64) })).rejects.toThrow("Inspect");
    await expect(manageSkillMarket({ action: "install", id: "unknown", revision: "a".repeat(64) })).rejects.toThrow("revision changed");
    await expect(manageSkillMarket({ action: "install", id: "ponytail", revision: "short" })).rejects.toThrow("Inspect");
    await expect(manageSkillMarket({ action: "delete" as "install", id: "ponytail", revision: "a".repeat(64) })).rejects.toThrow("Inspect");
    await expect(manageSkillMarket({ action: "remove", id: "PONYTAIL", revision: "a".repeat(64) })).rejects.toThrow("Inspect");
  });
});
