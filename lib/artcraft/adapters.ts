import { buildP0P1Command, type AdapterBuildContext } from "./adapters-p0-p1";
import { buildP2P5Command } from "./adapters-p2-p5";
import type { ArtCraftAdapterCommand } from "./types";

export type { AdapterBuildContext };

export async function buildArtCraftCommand(ctx: AdapterBuildContext): Promise<ArtCraftAdapterCommand> {
  const cmd = (await buildP0P1Command(ctx)) ?? (await buildP2P5Command(ctx));
  if (!cmd) {
    throw new Error(`No typed ArtCraft adapter exists for app "${ctx.appId}" and action "${ctx.action}"`);
  }
  return cmd;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  svg: "image/svg+xml", pdf: "application/pdf", csv: "text/csv; charset=utf-8",
  json: "application/json", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8",
  wav: "audio/wav", mp3: "audio/mpeg", ogg: "audio/ogg", mp4: "video/mp4", webm: "video/webm",
  stl: "model/stl", obj: "model/obj", glb: "model/gltf-binary",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mbox: "application/mbox", eml: "message/rfc822",
};

export function mimeTypeForFile(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  const ext = dot >= 0 ? filePath.slice(dot + 1).toLowerCase() : "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}
