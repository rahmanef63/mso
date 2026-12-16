// Typed, fixed-argv ArtCraft CLI adapters for P2 (CAD/3D), P3 (Media/Layout), P4 (Textures/Materials), and P5 (Mail/Note/Inspect).
import { promises as fs } from "node:fs";
import path from "node:path";
import type { AdapterBuildContext } from "./adapters-p0-p1";
import type { ArtCraftAdapterCommand } from "./types";

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v.trim() : fallback);
const num = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export async function buildP2P5Command(ctx: AdapterBuildContext): Promise<ArtCraftAdapterCommand | null> {
  const act = ctx.action.trim().toLowerCase();
  const input = ctx.inputPath;
  const p = ctx.params;

  if (ctx.appId === "cadcraft") {
    if (act === "inspect" && input) return { argv: ["info", input], outputKind: "cad", summary: "CADCraft drawing info" };
    const out = path.join(ctx.stagingDir, "cad.png");
    const argv = input ? ["convert", input, out] : ["run", "--sample", "--export", out];
    return { argv, expectedOutputFile: out, outputKind: "cad", summary: "CADCraft 2D drawing render" };
  }

  if (ctx.appId === "solidcraft") {
    if (!input) throw new Error("solidcraft requires typed spec JSON inputPath");
    const out = path.join(ctx.stagingDir, "model.stl");
    return { argv: ["run", input, "--out", out], expectedOutputFile: out, outputKind: "3d", summary: "SolidCraft parametric 3D build (STL)" };
  }

  if (ctx.appId === "filmcraft") {
    if (act !== "preview" && act !== "poster" && act !== "video-poster") {
      throw new Error("filmcraft only permits single poster frame preview under local RAM budget");
    }
    const out = path.join(ctx.stagingDir, "poster-540p.png");
    const seconds = String(num(p.seconds, 0, 0, 600));
    const scale = String(num(p.scale, 0.5, 0.25, 0.5));
    return { argv: ["--demo", "render", "--seconds", seconds, "--out", out, "--scale", scale], expectedOutputFile: out, outputKind: "image", summary: "FilmCraft poster frame (<=540p)" };
  }

  if (ctx.appId === "effectcraft") {
    const out = path.join(ctx.stagingDir, "effect-frame.png");
    return { argv: ["render-frame", "--out", out], expectedOutputFile: out, outputKind: "image", summary: "EffectCraft single preview frame" };
  }

  if (ctx.appId === "anicraft") {
    const out = path.join(ctx.stagingDir, "anim-frame.png");
    const frame = String(Math.trunc(num(p.frame, 12, 0, 1000)));
    return { argv: ["render", "--sample", "--frame", frame, "--out", out], expectedOutputFile: out, outputKind: "image", summary: `AniCraft keyframe ${frame}` };
  }

  if (ctx.appId === "soundcraft") {
    if (!input) throw new Error("soundcraft requires inputPath");
    if (act === "inspect") return { argv: ["info", input], outputKind: "audio", summary: "SoundCraft audio info" };
    const out = path.join(ctx.stagingDir, "converted.wav");
    return { argv: ["convert", input, out], expectedOutputFile: out, outputKind: "audio", summary: "SoundCraft audio conversion" };
  }

  if (ctx.appId === "designcraft") {
    const out = path.join(ctx.stagingDir, "design-preview.png");
    const scale = String(num(p.scale, 0.5, 0.2, 0.75));
    const argv = input ? ["run", "--in", input, "--scale", scale, "--export", out] : ["run", "--sample", "--scale", scale, "--export", out];
    return { argv, expectedOutputFile: out, outputKind: "image", summary: "DesignCraft layout preview" };
  }

  if (ctx.appId === "lightcraft") {
    if (!input) throw new Error("lightcraft requires inputPath");
    const exposure = String(num(p.exposure, 0.7, -3, 3));
    return { argv: ["run", "--import", input, "develop.set", "control=light.exposure", `value=${exposure}`], outputKind: "image", summary: `LightCraft develop exposure=${exposure}` };
  }

  if (ctx.appId === "texturecraft") {
    const out = path.join(ctx.stagingDir, "texture-128.tcraft");
    const res = String(Math.trunc(num(p.resolution, 128, 32, 128)));
    return { argv: ["new", "builtin:crate", out, "--resolution", res, "--sample"], expectedOutputFile: out, outputKind: "text", summary: `TextureCraft sample (${res}px cap)` };
  }

  if (ctx.appId === "materialcraft") {
    return { argv: ["info", input || "sample"], outputKind: "text", summary: "MaterialCraft graph info" };
  }

  if (ctx.appId === "mailcraft") {
    if (!input) throw new Error("mailcraft requires a local EML or MBOX inputPath");
    const ext = path.extname(input).toLowerCase();
    if (ext !== ".eml" && ext !== ".mbox") {
      throw new Error("mailcraft is restricted to local .eml and .mbox files");
    }
    const out = path.join(ctx.stagingDir, "converted.mbox");
    return { argv: ["convert", input, out], expectedOutputFile: out, outputKind: "text", summary: "MailCraft local EML/MBOX convert" };
  }

  if (ctx.appId === "notecraft") {
    const outDir = path.join(ctx.stagingDir, "notebooks");
    await fs.mkdir(outDir, { recursive: true, mode: 0o700 });
    return { argv: ["sample", "--notebooks", outDir], expectedOutputFile: outDir, outputDirMode: true, outputKind: "text", summary: "NoteCraft local sample notebook" };
  }

  if (ctx.appId === "craft-anything") {
    if (act !== "inspect" && act !== "capabilities") {
      throw new Error("craft-anything is restricted to read-only inspection without executing target code");
    }
    const mode = str(p.mode, "capabilities");
    if (mode === "commands") return { argv: ["commands", "--json"], outputKind: "text", summary: "Craft Anything read-only command catalog" };
    return { argv: ["capabilities", "--json"], outputKind: "text", summary: "Craft Anything read-only capability inspection" };
  }

  return null;
}
