import { drawReelFrame, reelFrameSize } from "./reel-frame.ts";
import type { ActiveTimelineClip, AspectRatioId, ReelCaption } from "./reel-model.ts";

export function downloadBlob(filename: string, blob: Blob): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // A large file may still be read after the click returns.
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

export function downloadJsonFile(filename: string, data: unknown): boolean {
  if (typeof document === "undefined" || typeof URL === "undefined") return false;
  downloadBlob(filename, new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  return true;
}

export function slugifyFilename(title: string, fallback: string): string {
  const clean = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return clean || fallback;
}

export function captureStageSnapshot(input: {
  title: string;
  aspect: AspectRatioId;
  active: ActiveTimelineClip | null;
  caption: ReelCaption | null;
  timeLabel: string;
  mediaEl: HTMLImageElement | HTMLVideoElement | null;
}): { ok: boolean; message: string } {
  if (typeof document === "undefined") {
    return { ok: false, message: "Snapshot requires a browser canvas." };
  }
  const { width, height } = reelFrameSize(input.aspect);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { ok: false, message: "Canvas 2D context is unavailable." };
  drawReelFrame(ctx, input);

  try {
    const url = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slugifyFilename(input.title, "reel")}-frame.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    return { ok: true, message: "Saved frame snapshot PNG." };
  } catch {
    return { ok: false, message: "Browser blocked PNG export for cross-origin media." };
  }
}
