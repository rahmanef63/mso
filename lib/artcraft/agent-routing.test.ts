import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listArtCraftApps } from "./manifest";
import { getOrGenerateUniversalPreview, resolveArtCraftPreviewArtifact } from "./preview-service";
import { routeArtCraftTask } from "./router";
import { executeArtCraftJob } from "./service";

let rootDir: string;
let inputPath: string;
beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-pure-"));
  inputPath = path.join(rootDir, "source.png");
  await sharp({ create: { width: 64, height: 32, channels: 3, background: "red" } }).png().toFile(inputPath);
});
afterEach(async () => { await fs.rm(rootDir, { recursive: true, force: true }); });

describe("agent execution and manual tools", () => {
  it("keeps 20 CLI adapters out of the launcher and exposes Jellykit", async () => {
    const registry = await fs.readFile("frontend/svelte/src/lib/shell/shell-registry.ts", "utf8");
    const apps = listArtCraftApps();
    expect(apps).toHaveLength(20);
    for (const app of apps) expect(registry).not.toContain('app: "' + app.id + '"');
    for (const suffix of ["", "-pdf", "-images", "-video", "-audio", "-developer"]) {
      expect(registry).toContain('app: "jellykit' + suffix + '"');
    }
  });

  it.each(["convert", "thumbnail"])("runs %s without a CLI install", async (action) => {
    const outputPath = path.join(rootDir, "small.webp");
    const job = await executeArtCraftJob({ action, inputPath, outputPath, params: { width: 24 } }, { rootDir, allowedRoots: [rootDir] });
    expect(job).toMatchObject({ status: "completed", engine: "pure-code", appId: null });
    expect(await sharp(outputPath).metadata()).toMatchObject({ format: "webp", width: 24, height: 12 });
    expect((await sharp(inputPath).metadata()).width).toBe(64);
  });

  it("provides a cached, displayable image and removes temporary files", async () => {
    const opts = { path: inputPath, rootDir, allowedRoots: [rootDir] };
    const preview = await getOrGenerateUniversalPreview(opts);
    expect(preview.artifacts[0]).toMatchObject({ kind: "image", width: 64, height: 32, artifactUrl: expect.stringContaining("/preview/artifact?") });
    expect(await getOrGenerateUniversalPreview(opts)).toMatchObject({ cached: true, cacheKey: preview.cacheKey });
    expect(await fs.readdir(path.join(rootDir, "staging"))).toEqual([]);
  });

  it("caches browser-native audio without exposing its source path as a URL", async () => {
    const audio = path.join(rootDir, "test file.wav");
    const wav = Buffer.alloc(60);
    wav.write("RIFF"); wav.writeUInt32LE(52, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(16, 40);
    await fs.writeFile(audio, wav);
    const opts = { path: audio, rootDir, allowedRoots: [rootDir] };
    const result = await getOrGenerateUniversalPreview(opts);
    expect(result.engine).toBe("pure-code");
    expect(result.artifacts[0]).toMatchObject({ mimeType: "audio/wav", artifactUrl: expect.stringContaining("/preview/artifact?") });
    expect(result.artifacts[0].artifactUrl).not.toContain(rootDir);
    const file = await resolveArtCraftPreviewArtifact(result, result.cacheKey, result.artifacts[0].fileName, rootDir);
    expect(await fs.readFile(file!.fullPath)).toEqual(wav);
    expect((await getOrGenerateUniversalPreview(opts)).cached).toBe(true);
  });

  it("protects source files and rejects output paths outside the workspace", async () => {
    const opts = { rootDir, allowedRoots: [rootDir] };
    const link = path.join(rootDir, "outside");
    await fs.symlink(path.dirname(rootDir), link, "dir");
    for (const outputPath of [inputPath, path.join(link, path.basename(rootDir) + ".png")]) {
      await expect(executeArtCraftJob({ action: "convert", inputPath, outputPath }, opts)).rejects.toMatchObject({ code: "OUTSIDE_ROOTS" });
    }
    expect((await sharp(inputPath).metadata()).width).toBe(64);
  });

  it("supports conversion without a user path and preserves layered output routing", async () => {
    const job = await executeArtCraftJob({ action: "convert", inputPath, params: { outputFormat: "webp" } }, { rootDir });
    expect(job.engine).toBe("pure-code");
    expect((await sharp(job.outputPath!).metadata()).format).toBe("webp");
    expect(routeArtCraftTask({ inputPath, action: "convert", outputFormat: "psd" })).toMatchObject({ engine: "artcraft", appId: "photocraft" });
    expect(routeArtCraftTask({ inputPath, action: "convert", preferEngine: "pure-code", appId: "photocraft" }).allowed).toBe(false);
  });

  it("keeps specialist work guarded and honors an intentional CLI override", () => {
    expect(routeArtCraftTask({ inputPath, action: "convert", memoryAdmissible: false }).engine).toBe("pure-code");
    expect(routeArtCraftTask({ inputPath, action: "convert", preferEngine: "artcraft" }).appId).toBe("photocraft");
    expect(routeArtCraftTask({ action: "edit", format: "psd", memoryAdmissible: false })).toMatchObject({ appId: "photocraft", allowed: false });
  });
});
