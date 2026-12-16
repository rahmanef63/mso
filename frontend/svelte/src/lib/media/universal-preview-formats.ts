// Formats that benefit from automatic Universal Preview (ArtCraft / structured preview).
export const ARTCRAFT_AUTO_PREVIEW_EXTS: ReadonlySet<string> = new Set([
  "psd", "xcf", "pcraft", "vcraft", "eps", "ai", "fig", "fcraft",
  "docx", "odt", "rtf", "wcraft", "xlsx", "ods", "gcraft",
  "pptx", "odp", "dcraft", "dxf", "dwg", "cadcraft",
  "stl", "step", "stp", "obj", "glb", "scraft",
  "filmcraft", "effectcraft", "ecrf", "anicraft", "acrf",
  "designcraft", "pub", "lcraft", "dng", "raw", "cr2", "nef", "arw",
  "tcraft", "mcraft", "mtlx", "eml", "mbox", "ncraft",
]);

export function extOfPath(path: string): string {
  const clean = path.trim().split(/[?#]/, 1)[0] ?? "";
  const base = clean.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

export function shouldAutoUniversalPreview(path: string): boolean {
  return ARTCRAFT_AUTO_PREVIEW_EXTS.has(extOfPath(path));
}
