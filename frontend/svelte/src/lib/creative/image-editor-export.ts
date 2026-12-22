import { uploadFsFiles } from "../files/files-extended-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { renderDocumentToCanvas } from "./image-editor-render.ts";
import { clampNumber, type EditorDocument, type ExportFormat } from "./image-editor-state.ts";

export function exportFormatMime(format: ExportFormat): string {
  if (format === "jpeg") return "image/jpeg";
  if (format === "webp") return "image/webp";
  return "image/png";
}

export function exportFormatExtension(format: ExportFormat): string {
  return format === "jpeg" ? "jpg" : format;
}

export function exportDocumentDataUrl(
  doc: EditorDocument,
  imageMap: ReadonlyMap<string, HTMLImageElement>,
  format: ExportFormat,
  qualityPercent: number,
): string {
  const canvas = document.createElement("canvas");
  // JPEG has no alpha: without a backdrop, transparent areas come out black.
  const flat = format === "jpeg" && doc.background === "transparent" ? { ...doc, background: "#ffffff" } : doc;
  const ok = renderDocumentToCanvas(canvas, flat, { imageMap, showSelection: false });
  if (!ok) throw new Error("Canvas 2D context is unavailable.");
  const mime = exportFormatMime(format);
  const quality = clampNumber(qualityPercent, 10, 100) / 100;
  return format === "png" ? canvas.toDataURL(mime) : canvas.toDataURL(mime, quality);
}

export function triggerImageDownload(dataUrl: string, format: ExportFormat): void {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = `edited-image.${exportFormatExtension(format)}`;
  link.click();
}

/** Decodes a canvas data URL. `fetch(dataUrl)` is not an option: the CSP blocks data: connections. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+);base64,(.+)$/.exec(dataUrl);
  if (!match) throw new Error("Canvas export produced no image data.");
  const binary = atob(match[2]!);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1]! });
}

export function splitExportTarget(targetPath: string): { dir: string; name: string } {
  const trimmed = targetPath.trim();
  if (!trimmed) throw new Error("Target VPS path is required.");
  const slash = trimmed.lastIndexOf("/");
  const name = trimmed.slice(slash + 1);
  if (slash < 0 || !name || name === "." || name === ".." || name === "~") {
    throw new Error("Enter a full file path such as ~/Pictures/edited-image.png.");
  }
  return { dir: slash === 0 ? "/" : trimmed.slice(0, slash), name };
}

/** Uploads real image bytes. The text write route would store the data URL string, not an image. */
export async function saveExportToVps(
  targetPath: string,
  dataUrl: string,
  signal: AbortSignal,
  fetcher = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<void> {
  const { dir, name } = splitExportTarget(targetPath);
  const blob = dataUrlToBlob(dataUrl);
  const outcome = await uploadFsFiles(
    dir, [{ file: new File([blob], name, { type: blob.type }), relPath: name }], signal, { fetcher, bridge },
  );
  if (outcome.failed.length > 0 || outcome.written < 1) throw new Error("The host did not save the exported image.");
}
