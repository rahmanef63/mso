import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendRevision, computePreviewCacheKey, listRevisions, readPreviewCache, resolveAuthorizedArtifact, writePreviewCache } from "./preview-cache";
import { ensureArtCraftDirs, getArtCraftDirs, type ArtCraftDirs } from "./paths";
import { parseCsvPaginated, runPureCodeOperation, sanitizeSvgMarkup } from "./pure-code";
import { DEFAULT_PREVIEW_CAPS, routeArtCraftTask } from "./router";
import type { ArtCraftRevisionRecord, UniversalPreviewPayload } from "./types";

let tmpRoot = "";
let dirs: ArtCraftDirs;

function makePayload(cacheKey: string, overrides: Partial<UniversalPreviewPayload> = {}): UniversalPreviewPayload {
  return {
    cacheKey, cached: false, tenantId: "tenant-a", projectId: "proj-a", sourcePath: "/src/file.psd", sourceName: "file.psd", sourceSha256: "a".repeat(64), sourceSizeBytes: 8, kind: "image", engine: "artcraft", appId: "photocraft", toolVersion: "1.0.0", status: "ready", reason: "rendered",
    artifacts: [{ fileName: "thumb.png", mimeType: "image/png", sizeBytes: 8, sha256: "b".repeat(64), kind: "image" }], revisions: [], createdAt: new Date().toISOString(), ...overrides,
  };
}

beforeAll(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "artcraft-r1-"));
  dirs = await ensureArtCraftDirs(tmpRoot);
});

afterAll(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

describe("VEA pure-code routing", () => {
  it("routes simple formats and cached previews to pure-code with zero ArtCraft spawn", () => {
    expect(DEFAULT_PREVIEW_CAPS).toEqual({ imageMaxPx: 1920, videoPosterHeightPx: 540, textureResolutionPx: 128 });
    const cases: Array<[string, string]> = [["csv", "inspect"], ["tsv", "filter"], ["json", "query"], ["md", "preview"], ["svg", "preview"], ["svg", "sanitize"], ["png", "resize"], ["jpg", "preview"], ["webp", "inspect"], ["wav", "preview"]];
    for (const [format, action] of cases) {
      const decision = routeArtCraftTask({ action, format });
      expect(decision.engine).toBe("pure-code");
      expect(decision.appId).toBeNull();
      expect(decision.allowed).toBe(true);
      expect(decision.policySource).toBe("vea");
    }
    const cached = routeArtCraftTask({ action: "preview", format: "pdf", cachedPreviewAvailable: true });
    expect(cached).toMatchObject({ engine: "pure-code", appId: null, policySource: "vea", allowed: true, reason: "Cached preview hit; zero ArtCraft spawn." });
    const byPath = routeArtCraftTask({ action: "resize", inputPath: "/tmp/photo.JPG" });
    expect(byPath.engine).toBe("pure-code");
    expect(byPath.appId).toBeNull();
  });
});

describe("pure-code engine", () => {
  it("sanitizes active SVG markup", () => {
    const raw = `<svg onload="alert(1)"><script>alert(1)</script><foreignObject><iframe src="https://x.test"></iframe></foreignObject><a href="javascript:alert(1)">x</a><a xlink:href="https://evil.test/x.png">y</a><rect width="1" height="1"/></svg>`;
    const out = sanitizeSvgMarkup(raw);
    expect(out.svg).not.toMatch(/<script/i);
    expect(out.svg).not.toMatch(/onload\s*=/i);
    expect(out.svg).not.toMatch(/foreignObject/i);
    expect(out.svg).not.toMatch(/javascript:/i);
    expect(out.svg).not.toMatch(/https?:\/\//i);
    expect(out.svg).toContain("<svg");
    expect(out.svg).toContain("<rect");
    expect(out.stripped).toContain("<script>");
    expect(out.stripped).toContain("event-handler");
  });

  it("parses quoted CSV and runs pure-code CSV, JSON, SVG and EML operations", async () => {
    const parsed = parseCsvPaginated('name,note\r\n"Ada","a ""quoted"" note"\r\nBob,"line1\nline2"\r\n', { page: 1, pageSize: 1 });
    expect(parsed.columns).toEqual(["name", "note"]);
    expect(parsed.rows).toEqual([["Ada", 'a "quoted" note']]);
    expect(parsed.totalRows).toBe(2);
    expect(parsed.truncated).toBe(false);
    const csv = path.join(tmpRoot, "data.csv");
    await fs.writeFile(csv, "id,name\n1,Ada\n2,Bob\n");
    const filtered = await runPureCodeOperation({ action: "filter", inputPath: csv, params: { column: "name", equals: "Ada" } });
    expect(filtered.kind).toBe("table");
    expect(filtered.table?.rows).toEqual([["1", "Ada"]]);
    const json = path.join(tmpRoot, "data.json");
    await fs.writeFile(json, JSON.stringify({ a: { b: [10, 20] } }));
    const query = await runPureCodeOperation({ action: "query", inputPath: json, params: { path: "a.b[1]" } });
    expect((query.data as { value: unknown }).value).toBe(20);
    const svg = path.join(tmpRoot, "x.svg");
    await fs.writeFile(svg, '<svg><script>1</script><rect/></svg>');
    const sanitized = await runPureCodeOperation({ action: "sanitize", inputPath: svg });
    expect(sanitized.sanitizedSvg).not.toContain("<script");
    const eml = path.join(tmpRoot, "mail.eml");
    await fs.writeFile(eml, "From: a@b.test\r\nTo: c@d.test\r\nSubject: Hi\r\nDate: now\r\n\r\n<html><script>x()</script><p>Hello</p></html>");
    const mail = await runPureCodeOperation({ action: "preview", inputPath: eml });
    expect(mail.data?.from).toBe("a@b.test");
    expect(mail.data?.subject).toBe("Hi");
    expect(mail.textPreview).not.toContain("<script");
    expect(mail.textPreview).toContain("Hello");
  });

  it("caps pure-code sharp resize at 1920px long edge", async () => {
    const inputPath = path.join(tmpRoot, "wide.png");
    const outputPath = path.join(tmpRoot, "wide-resized.png");
    await sharp({ create: { width: 3000, height: 1500, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toFile(inputPath);
    const result = await runPureCodeOperation({ action: "resize", inputPath, outputPath, params: { width: 3000 } });
    expect(result.kind).toBe("image");
    expect(result.outputPath).toBe(outputPath);
    const meta = await sharp(outputPath).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(1920);
    expect(meta.width).toBe(1920);
    expect(meta.height).toBe(960);
  });
});

describe("ArtCraft routing and safety", () => {
  it("routes complex formats to exact ArtCraft apps with clear reasons", () => {
    const cases: Array<[string, string, string]> = [
      ["psd", "inspect", "photocraft"], ["docx", "convert", "wordcraft"], ["xlsx", "preview", "gridcraft"], ["pptx", "inspect", "deckcraft"],
      ["pdf", "preview", "pdfcraft"], ["dxf", "inspect", "cadcraft"], ["stl", "inspect", "solidcraft"], ["tcraft", "generate", "texturecraft"],
      ["eml", "convert", "mailcraft"], ["svg", "edit", "vectorcraft"], ["fig", "inspect", "figcraft"], ["mcraft", "inspect", "materialcraft"], ["ncraft", "sample", "notecraft"],
    ];
    for (const [format, action, appId] of cases) {
      const decision = routeArtCraftTask({ action, format });
      expect(decision.engine).toBe("artcraft");
      expect(decision.appId).toBe(appId);
      expect(decision.allowed).toBe(true);
      expect(decision.policySource).toBe("vea");
      expect(decision.reason.toLowerCase()).toContain(appId);
    }
    expect(routeArtCraftTask({ action: "preview", format: "svg", fidelity: "high" }).appId).toBe("vectorcraft");
    expect(routeArtCraftTask({ action: "convert", format: "csv" }).appId).toBe("gridcraft");
    expect(routeArtCraftTask({ action: "poster", format: "mp4" }).appId).toBe("filmcraft");
  });

  it("honors allowed overrides, validates safety and blocks disallowed ArtCraft runs", () => {
    const pure = routeArtCraftTask({ action: "inspect", format: "csv", preferEngine: "pure-code" });
    expect(pure).toMatchObject({ engine: "pure-code", appId: null, policySource: "explicit-override", allowed: true });
    expect(routeArtCraftTask({ action: "inspect", format: "psd", preferEngine: "pure-code" }).allowed).toBe(false);
    expect(routeArtCraftTask({ action: "inspect", appId: "PhotoCraft" }).appId).toBe("photocraft");
    const unsafeCode = routeArtCraftTask({ action: "run", appId: "craft-anything" });
    expect(unsafeCode.allowed).toBe(false);
    expect(unsafeCode.blockReason).toContain("craft-anything");
    expect(routeArtCraftTask({ action: "inspect", appId: "craft-anything" }).allowed).toBe(true);
    const fullVideo = routeArtCraftTask({ action: "full-render", appId: "filmcraft" });
    expect(fullVideo.allowed).toBe(false);
    expect(fullVideo.blockReason).toContain("Full video render");
    const noArtCraft = routeArtCraftTask({ action: "inspect", format: "psd", allowArtCraft: false });
    expect(noArtCraft.allowed).toBe(false);
    expect(noArtCraft.blockReason).toContain("allowArtCraft");
    expect(noArtCraft.fallbackHint).toBeTruthy();
    expect(routeArtCraftTask({ action: "inspect", format: "csv", allowArtCraft: false }).allowed).toBe(true);
    const lowMemory = routeArtCraftTask({ action: "inspect", format: "psd", memoryAdmissible: false, memoryBlockReason: "cgroup headroom 12MiB" });
    expect(lowMemory.allowed).toBe(false);
    expect(lowMemory.blockReason).toContain("cgroup headroom 12MiB");
    expect(lowMemory.fallbackHint).toBeTruthy();
  });
});

describe("scoped preview cache and revisions", () => {
  it("persists, hits, misses on revision/toolVersion/options and blocks cross-scope reads", async () => {
    const sourceSha256 = "a".repeat(64);
    const base = { tenantId: "tenant-a", projectId: "proj-a", sourceSha256, revision: "rev1", toolVersion: "1.0.0", options: { width: 800, mode: "fit" } };
    const key = computePreviewCacheKey(base);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(computePreviewCacheKey({ ...base, options: { mode: "fit", width: 800 } })).toBe(key);
    expect(computePreviewCacheKey({ ...base, revision: "rev2" })).not.toBe(key);
    expect(computePreviewCacheKey({ ...base, toolVersion: "1.0.1" })).not.toBe(key);
    expect(computePreviewCacheKey({ ...base, options: { width: 801 } })).not.toBe(key);
    const staged = path.join(tmpRoot, "staged.png");
    await fs.writeFile(staged, Buffer.from("fake-png"));
    await writePreviewCache(dirs, makePayload(key), [{ srcPath: staged, fileName: "thumb.png" }]);
    const hit = await readPreviewCache(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, key);
    expect(hit).not.toBeNull();
    expect(hit?.cached).toBe(true);
    expect(await readPreviewCache(getArtCraftDirs(tmpRoot), { tenantId: "tenant-a", projectId: "proj-a" }, key)).not.toBeNull();
    expect(await readPreviewCache(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, computePreviewCacheKey({ ...base, revision: "rev2" }))).toBeNull();
    const ok = await resolveAuthorizedArtifact(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, key, "thumb.png");
    expect(ok?.mimeType).toBe("image/png");
    expect(ok?.sizeBytes).toBe(8);
    await expect(resolveAuthorizedArtifact(dirs, { tenantId: "tenant-a", projectId: "proj-b" }, key, "thumb.png")).resolves.toBeNull();
    await expect(resolveAuthorizedArtifact(dirs, { tenantId: "tenant-b", projectId: "proj-a" }, key, "thumb.png")).resolves.toBeNull();
    await expect(resolveAuthorizedArtifact(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, key, "../preview.json")).rejects.toThrow();
    const dir = path.dirname(ok!.fullPath);
    await fs.writeFile(path.join(dir, "extra.txt"), "x");
    await expect(resolveAuthorizedArtifact(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, key, "extra.txt")).resolves.toBeNull();
    await fs.symlink(ok!.fullPath, path.join(dir, "link.png"));
    await fs.writeFile(path.join(dir, "preview.json"), JSON.stringify(makePayload(key, { artifacts: [{ fileName: "link.png", mimeType: "image/png", sizeBytes: 8, sha256: "b".repeat(64), kind: "image" }] })));
    await expect(resolveAuthorizedArtifact(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, key, "link.png")).rejects.toThrow(/symlink/i);
  });

  it("misses when a declared artifact is missing and scopes revision history", async () => {
    const key = computePreviewCacheKey({ tenantId: "tenant-missing", projectId: "proj-m", sourceSha256: "d".repeat(64), revision: "r1", toolVersion: "1.0.0" });
    const staged = path.join(tmpRoot, "staged-missing.png");
    await fs.writeFile(staged, Buffer.from("fake-png"));
    await writePreviewCache(dirs, makePayload(key, { tenantId: "tenant-missing", projectId: "proj-m" }), [{ srcPath: staged, fileName: "thumb.png" }]);
    const ok = await resolveAuthorizedArtifact(dirs, { tenantId: "tenant-missing", projectId: "proj-m" }, key, "thumb.png");
    await fs.unlink(ok!.fullPath);
    expect(await readPreviewCache(dirs, { tenantId: "tenant-missing", projectId: "proj-m" }, key)).toBeNull();
    const rev: ArtCraftRevisionRecord = {
      revisionId: "r1", createdAt: new Date().toISOString(), tenantId: "tenant-a", projectId: "proj-a", sourcePath: "/src/file.psd",
      sourceSha256: "a".repeat(64), outputPath: "/out/file.png", outputSha256: "c".repeat(64), engine: "artcraft", appId: "photocraft",
      toolVersion: "1.0.0", action: "preview", jobId: "job1", sizeBytes: 8, summary: "rendered",
    };
    await appendRevision(dirs, rev);
    expect((await listRevisions(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, "/src/file.psd")).length).toBe(1);
    expect(await listRevisions(dirs, { tenantId: "tenant-a", projectId: "proj-a" }, "/src/other.psd")).toEqual([]);
    expect(await listRevisions(dirs, { tenantId: "tenant-a", projectId: "proj-b" })).toEqual([]);
    expect(await listRevisions(dirs, { tenantId: "tenant-b", projectId: "proj-a" })).toEqual([]);
  });
});
