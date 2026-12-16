// Typed, fixed-argv ArtCraft CLI adapters for P0 (Photo/Vector/Fig) and P1 (Word/Grid/Deck/Pdf).
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ArtCraftAdapterCommand } from "./types";

export interface AdapterBuildContext {
  appId: string;
  action: string;
  inputPath?: string;
  stagingDir: string;
  params: Record<string, unknown>;
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v.trim() : fallback);
const num = (v: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const safeExt = (raw: string, allowed: readonly string[], fallback: string): string => {
  const clean = raw.toLowerCase().replace(/^\./, "");
  return allowed.includes(clean) ? clean : fallback;
};
const SAFE_CMD_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$/;

function assertCommandId(raw: string, fallback: string): string {
  const cmd = raw.trim() || fallback;
  if (!SAFE_CMD_ID.test(cmd)) throw new Error(`Unsafe ArtCraft command id: "${raw}"`);
  return cmd;
}

export async function buildP0P1Command(ctx: AdapterBuildContext): Promise<ArtCraftAdapterCommand | null> {
  const act = ctx.action.trim().toLowerCase();
  const input = ctx.inputPath;
  const p = ctx.params;

  if (ctx.appId === "photocraft") {
    if (!input) throw new Error("photocraft requires inputPath");
    if (act === "inspect") return { argv: ["info", input], outputKind: "text", summary: "PhotoCraft document info" };
    if (act === "edit") {
      const ext = safeExt(str(p.outputFormat, "pcraft"), ["pcraft", "psd", "png", "jpg", "webp"], "pcraft");
      const out = path.join(ctx.stagingDir, `edited.${ext}`);
      const cmd = assertCommandId(str(p.command, "layer.new.layer"), "layer.new.layer");
      const cmdParams = p.commandParams && typeof p.commandParams === "object" ? p.commandParams : { name: "MSO Revision" };
      return {
        argv: ["run", input, "--cmd", cmd, "--params", JSON.stringify(cmdParams), "--out", out],
        expectedOutputFile: out,
        outputKind: ext === "pcraft" || ext === "psd" ? "unavailable" : "image",
        summary: `PhotoCraft edit (${cmd})`,
      };
    }
    const ext = act === "preview" ? "png" : safeExt(str(p.outputFormat, "png"), ["png", "jpg", "jpeg", "webp", "pcraft", "psd"], "png");
    const out = path.join(ctx.stagingDir, `out.${ext}`);
    return { argv: ["convert", input, out], expectedOutputFile: out, outputKind: "image", summary: `PhotoCraft ${act} to ${ext}` };
  }

  if (ctx.appId === "vectorcraft") {
    if (!input) throw new Error("vectorcraft requires inputPath");
    const out = path.join(ctx.stagingDir, act === "edit" ? `edited.${safeExt(str(p.outputFormat, "svg"), ["svg", "png", "pdf", "vcraft"], "svg")}` : "preview.png");
    if (act === "inspect") return { argv: ["run", "--in", input, "--export", out], expectedOutputFile: out, outputKind: "image", summary: "VectorCraft inspect/export" };
    const args = ["run", "--in", input];
    const cmd = str(p.command);
    if (act === "edit" && cmd) {
      const cmdId = assertCommandId(cmd, "");
      const cmdParams = p.commandParams && typeof p.commandParams === "object" ? JSON.stringify(p.commandParams) : "{}";
      args.push("--cmd", `${cmdId}=${cmdParams}`);
    }
    args.push("--export", out);
    return { argv: args, expectedOutputFile: out, outputKind: out.endsWith(".svg") ? "svg" : "image", summary: `VectorCraft ${act}` };
  }

  if (ctx.appId === "figcraft") {
    if (!input) throw new Error("figcraft requires inputPath");
    if (act === "inspect") return { argv: ["info", input], outputKind: "text", summary: "FigCraft document info" };
    if (act === "edit") {
      const ext = safeExt(str(p.outputFormat, "png"), ["figcraft", "png", "svg"], "png");
      const out = path.join(ctx.stagingDir, `edited.${ext}`);
      const cmdId = assertCommandId(str(p.command, "document.setTitle"), "document.setTitle");
      const cmdParams = p.commandParams && typeof p.commandParams === "object" ? p.commandParams : {};
      const scriptPath = path.join(ctx.stagingDir, "figcraft-steps.json");
      await fs.writeFile(scriptPath, JSON.stringify([{ command: cmdId, params: cmdParams }]), "utf8");
      return {
        argv: ["run", "--in", input, scriptPath, "--out", out],
        expectedOutputFile: out,
        outputKind: ext === "svg" ? "svg" : ext === "png" ? "image" : "unavailable",
        summary: `FigCraft edit (${cmdId})`,
      };
    }
    const ext = act === "preview" ? "png" : safeExt(str(p.outputFormat, "png"), ["png", "svg", "figcraft"], "png");
    const out = path.join(ctx.stagingDir, `out.${ext}`);
    return { argv: ["convert", input, out], expectedOutputFile: out, outputKind: ext === "svg" ? "svg" : "image", summary: `FigCraft ${act}` };
  }

  if (ctx.appId === "wordcraft") {
    if (!input) throw new Error("wordcraft requires inputPath");
    if (act === "edit") {
      const ext = safeExt(str(p.outputFormat, "docx"), ["docx", "pdf", "md", "txt", "png"], "docx");
      const out = path.join(ctx.stagingDir, `edited.${ext}`);
      const text = str(p.text, "MSO Revision");
      const cmd = assertCommandId(str(p.command, "text.insert"), "text.insert");
      const cmdParams = p.commandParams && typeof p.commandParams === "object" ? p.commandParams : { text };
      return {
        argv: ["run", "--file", input, "--cmd", `${cmd}=${JSON.stringify(cmdParams)}`, "--save", out],
        expectedOutputFile: out,
        outputKind: ext === "png" ? "image" : ext === "pdf" ? "pdf-pages" : "text",
        summary: `WordCraft edit (${cmd})`,
      };
    }
    const ext = act === "preview" ? "png" : safeExt(str(p.outputFormat, "pdf"), ["pdf", "docx", "txt", "md", "png", "html"], "pdf");
    const out = path.join(ctx.stagingDir, `out.${ext}`);
    return { argv: ["convert", input, out], expectedOutputFile: out, outputKind: ext === "png" ? "image" : ext === "pdf" ? "pdf-pages" : "text", summary: `WordCraft ${act} to ${ext}` };
  }

  if (ctx.appId === "gridcraft") {
    if (!input) throw new Error("gridcraft requires inputPath");
    if (act === "inspect") return { argv: ["info", input, "--json"], outputKind: "text", summary: "GridCraft workbook info" };
    if (act === "edit") {
      const ext = safeExt(str(p.outputFormat, "xlsx"), ["xlsx", "csv", "json"], "xlsx");
      const out = path.join(ctx.stagingDir, `edited.${ext}`);
      const cmd = assertCommandId(str(p.command, "cell.set"), "cell.set");
      const cmdParams = p.commandParams && typeof p.commandParams === "object" ? p.commandParams : { cell: str(p.cell, "D1"), input: str(p.value, "MSO") };
      return { argv: ["run", "--in", input, "--cmd", `${cmd}=${JSON.stringify(cmdParams)}`, "--out", out], expectedOutputFile: out, outputKind: "table", summary: `GridCraft edit (${cmd})` };
    }
    if (act === "preview") {
      const out = path.join(ctx.stagingDir, "preview.csv");
      return { argv: ["convert", input, out], expectedOutputFile: out, outputKind: "table", summary: "GridCraft table preview" };
    }
    const ext = safeExt(str(p.outputFormat, "xlsx"), ["xlsx", "csv", "tsv", "json", "pdf"], "xlsx");
    const out = path.join(ctx.stagingDir, `out.${ext}`);
    return { argv: ["convert", input, out], expectedOutputFile: out, outputKind: ext === "pdf" ? "pdf-pages" : "table", summary: `GridCraft convert to ${ext}` };
  }

  if (ctx.appId === "deckcraft") {
    if (act === "inspect" && input) return { argv: ["info", input], outputKind: "text", summary: "DeckCraft outline info" };
    if (act === "edit") {
      const ext = safeExt(str(p.outputFormat, "pptx"), ["pptx", "deckcraft", "pdf"], "pptx");
      const out = path.join(ctx.stagingDir, `edited.${ext}`);
      const cmd = assertCommandId(str(p.command, "slide.new"), "slide.new");
      const cmdParams = p.commandParams && typeof p.commandParams === "object" ? p.commandParams : { title: str(p.title, "MSO Slide Revision") };
      const args = ["run", ...(input ? ["--in", input] : []), "--cmd", `${cmd}=${JSON.stringify(cmdParams)}`, "--save", out];
      return { argv: args, expectedOutputFile: out, outputKind: "slides", summary: `DeckCraft edit (${cmd})` };
    }
    const slidesDir = path.join(ctx.stagingDir, "slides");
    await fs.mkdir(slidesDir, { recursive: true, mode: 0o700 });
    const scale = String(num(p.scale, 0.5, 0.2, 1.0));
    const args = input ? ["render", input, "--all", "--scale", scale, slidesDir] : ["render", "--sample", "--all", "--scale", scale, slidesDir];
    return { argv: args, expectedOutputFile: slidesDir, outputDirMode: true, outputKind: "slides", summary: "DeckCraft slide preview" };
  }

  if (ctx.appId === "pdfcraft") {
    if (!input) throw new Error("pdfcraft requires inputPath");
    if (act === "inspect") return { argv: ["info", input], outputKind: "text", summary: "PdfCraft document info" };
    if (act === "edit") {
      const out = path.join(ctx.stagingDir, "edited.pdf");
      const args = ["edit", input, "--out", out];
      const title = str(p.title);
      const author = str(p.author);
      const rotate = str(p.rotate);
      if (title) args.push("--title", title);
      if (author) args.push("--author", author);
      if (rotate && /^\d+(?:,\d+)*:(?:90|180|270)$/.test(rotate)) args.push("--rotate", rotate);
      if (args.length === 4) args.push("--title", "MSO Revised PDF");
      return { argv: args, expectedOutputFile: out, outputKind: "pdf-pages", summary: "PdfCraft metadata/page edit" };
    }
    const page = Math.trunc(num(p.page, 1, 1, 200));
    const dpi = Math.trunc(num(p.dpi, 96, 48, 150));
    const out = path.join(ctx.stagingDir, `page-${page}.png`);
    return { argv: ["render", input, "--page", String(page), "--dpi", String(dpi), "--out", out], expectedOutputFile: out, outputKind: "pdf-pages", summary: `PdfCraft render page ${page} at ${dpi} DPI` };
  }

  return null;
}
