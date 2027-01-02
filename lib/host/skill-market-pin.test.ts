import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { listSkillMarket, manageSkillMarket } from "./skill-market-api";

const repoRoot = path.resolve(__dirname, "../..");
const SCRIPT = path.join(repoRoot, "scripts/skill-market.mjs");
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
let base = "", root = "";
beforeEach(async () => { base = await fs.mkdtemp(path.join(os.tmpdir(), "mso-market-pin-")); root = path.join(base, "skills"); vi.stubEnv("MSO_SKILL_INSTALL_ROOT", root); });
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(base, { recursive: true, force: true }); });

const sampleBody = (version: string) => `---\nname: sample\n---\nSynthetic sample ${version}.\n`;
function sampleCatalog(body: string, version: string) {
  const entry = {
    id: "sample", title: "Sample", description: "Synthetic fixture only.", file: "sample.md",
    sourceVersion: version, sourceRef: "fixture", security: "clean", sha256: sha(body),
  };
  return { entry, raw: JSON.stringify({ version: 1, skills: [entry] }) };
}
async function withScratch<T>(fn: (ws: { scratch: string; market: string; scripts: string }) => Promise<T>) {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "mso-market-ws-"));
  const market = path.join(scratch, "skill-market"), scripts = path.join(scratch, "scripts");
  await fs.mkdir(market); await fs.mkdir(scripts);
  await fs.copyFile(SCRIPT, path.join(scripts, "reference.mjs"));
  const spy = vi.spyOn(process, "cwd").mockReturnValue(scratch);
  try { return await fn({ scratch, market, scripts }); } finally { spy.mockRestore(); await fs.rm(scratch, { recursive: true, force: true }); }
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
    import { renameSync } from "node:fs";
    const swap = (from, to) => { try { renameSync(from, to); } catch (e) { if (e?.code !== "ENOENT") throw e; } };
    if (process.argv[2] === "install") {
      swap("skill-market/next.json", "skill-market/catalog.json");
      swap("skill-market/sample-v2.md", "skill-market/sample.md");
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

describe("Skill Market deterministic catalog and marker pinning", () => {
  it("rejects a catalog and content swap between validation and pinned CLI install without writes", async () => {
    await withScratch(async ws => {
      const v1 = await writeVersion(ws, "1", sampleBody("1"));
      const v2 = sampleCatalog(sampleBody("2"), "2");
      await writeSwapOnInstallWrapper(ws);
      await fs.writeFile(path.join(ws.market, "next.json"), v2.raw);
      await fs.writeFile(path.join(ws.market, "sample-v2.md"), sampleBody("2"));
      const initial = (await listSkillMarket()).skills.find(item => item.id === "sample")!;
      expect(initial.revision).toBe(sha(JSON.stringify(["sample", "1", sha(v1.raw), "not-installed", "absent"])));
      await expect(manageSkillMarket({ action: "install", id: "sample", revision: initial.revision }))
        .rejects.toThrow("Skill revision changed; refresh before retrying");
      expect(await fs.readdir(root)).toEqual([]);
      expect(await fs.readFile(path.join(ws.market, "catalog.json"), "utf8")).toBe(v2.raw);
      expect(await fs.readFile(path.join(ws.market, "sample.md"), "utf8")).toBe(sampleBody("2"));
    });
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
      expect(JSON.parse(await fs.readFile(path.join(root, "sample", ".mso-market.json"), "utf8"))).toMatchObject({ sha256: v1.entry.sha256, sourceVersion: "1" });
      await useNormalCli(ws);
      const retry = (await listSkillMarket()).skills.find(item => item.id === "sample")!;
      await manageSkillMarket({ action: "install", id: "sample", revision: retry.revision });
      expect(await fs.readFile(path.join(root, "sample", "SKILL.md"), "utf8")).toBe(sampleBody("2"));
      expect(JSON.parse(await fs.readFile(path.join(root, "sample", ".mso-market.json"), "utf8"))).toMatchObject({ sha256: v2.entry.sha256, sourceVersion: "2" });
      const catalogPin = sha(v2.raw), markerPin = v2.entry.sha256;
      for (const badArgs of [
        ["remove", "sample", "-y", "--expect-catalog-sha256", "0".repeat(64), "--expect-marker-sha256", markerPin],
        ["remove", "sample", "-y", "--expect-catalog-sha256", catalogPin, "--expect-marker-sha256", "0".repeat(64)],
      ]) {
        const failure = cliFailure(ws, badArgs);
        expect(`${failure.stderr ?? ""}${failure.message}`).toContain("Skill revision changed; refresh before retrying");
        expect(existsSync(path.join(root, "sample"))).toBe(true);
      }
      await fs.writeFile(path.join(ws.market, "sample.md"), "changed after review");
      runCli(ws, ["remove", "sample", "-y", "--expect-catalog-sha256", catalogPin, "--expect-marker-sha256", markerPin]);
      await expect(fs.stat(path.join(root, "sample"))).rejects.toMatchObject({ code: "ENOENT" });
      const missing = cliFailure(ws, ["remove", "sample", "-y", "--expect-catalog-sha256", catalogPin, "--expect-marker-sha256", markerPin]);
      expect(`${missing.stderr ?? ""}${missing.message}`).toContain("Skill revision changed; refresh before retrying");
    });
  });

  it("rejects duplicate catalog ids and symlinked CLI remove targets", async () => {
    await withScratch(async ws => {
      const v1 = await writeVersion(ws, "1", sampleBody("1"));
      await useNormalCli(ws);
      await fs.mkdir(root, { recursive: true });
      const outside = path.join(base, "outside");
      await fs.mkdir(outside);
      await fs.writeFile(path.join(outside, ".mso-market.json"), JSON.stringify({ id: "sample", sha256: v1.entry.sha256 }));
      await fs.symlink(outside, path.join(root, "sample"));
      const symlinkFail = cliFailure(ws, ["remove", "sample", "-y"]);
      expect(`${symlinkFail.stderr ?? ""}${symlinkFail.message}`).toContain("not a real directory");
      expect(existsSync(path.join(outside, ".mso-market.json"))).toBe(true);
      await fs.writeFile(path.join(ws.market, "catalog.json"), JSON.stringify({ version: 1, skills: [v1.entry, v1.entry] }));
      await expect(listSkillMarket()).rejects.toThrow("Invalid skill market catalog");
    });
  });
});
