// One frame of the reel on a canvas. The PNG snapshot and the video export share it.
import { filterCssForPreset, getAspectPreset, type ActiveTimelineClip, type AspectRatioId, type ReelCaption } from "./reel-model.ts";

const STAGE = { backdrop: "#11131a", title: "#f4f4f7", meta: "#cbd5e1", text: "#ffffff" };

export type ReelFrame = {
  aspect: AspectRatioId;
  active: ActiveTimelineClip | null;
  caption: ReelCaption | null;
  timeLabel: string;
  mediaEl: HTMLImageElement | HTMLVideoElement | null;
};

/** Drawing units are half the output size; the video export scales them up by two. */
export function reelFrameSize(aspect: AspectRatioId): { width: number; height: number } {
  const preset = getAspectPreset(aspect);
  return { width: Math.round(preset.width / 2), height: Math.round(preset.height / 2) };
}

export function wrapWords(text: string, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines.length && fits(joined)) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
}

function applyTransition(ctx: CanvasRenderingContext2D, active: ActiveTimelineClip, w: number, h: number) {
  if (!active.inTransition) return;
  const p = active.transitionProgress;
  if (active.clip.transition === "fade") ctx.globalAlpha = p;
  else if (active.clip.transition === "slide") {
    ctx.globalAlpha = 0.4 + p * 0.6;
    ctx.translate((1 - p) * w * 0.07, 0);
  } else if (active.clip.transition === "zoom") {
    const scale = 1.12 - p * 0.12;
    ctx.globalAlpha = 0.5 + p * 0.5;
    ctx.translate((w * (1 - scale)) / 2, (h * (1 - scale)) / 2);
    ctx.scale(scale, scale);
  }
}

function drawMedia(ctx: CanvasRenderingContext2D, frame: ReelFrame, w: number, h: number) {
  const { active, mediaEl } = frame;
  if (!active) return;
  if (!mediaEl) {
    ctx.textAlign = "center";
    ctx.fillStyle = STAGE.title;
    ctx.font = "700 28px system-ui, sans-serif";
    ctx.fillText(active.clip.title, w / 2, h / 2 - 10, w - 48);
    ctx.fillStyle = STAGE.meta;
    ctx.font = "500 16px monospace";
    ctx.fillText(frame.timeLabel, w / 2, h / 2 + 24);
    return;
  }
  const video = mediaEl instanceof HTMLVideoElement;
  const sw = video ? mediaEl.videoWidth : mediaEl.naturalWidth;
  const sh = video ? mediaEl.videoHeight : mediaEl.naturalHeight;
  if (!(sw > 0 && sh > 0)) return;
  const ratio = (active.clip.fit === "contain" ? Math.min : Math.max)(w / sw, h / sh);
  ctx.filter = filterCssForPreset(active.clip.filter);
  ctx.drawImage(mediaEl, (w - sw * ratio) / 2, (h - sh * ratio) / 2, sw * ratio, sh * ratio);
}

function drawCaption(ctx: CanvasRenderingContext2D, frame: ReelFrame, w: number, h: number) {
  const { caption } = frame;
  const style = caption?.style ?? "classic";
  const raw = caption?.text || frame.active?.clip.caption || "";
  if (!raw.trim()) return;
  const size = Math.round((caption?.fontSizePx ?? 16) * 1.4);
  ctx.font = `${style === "bold" ? 800 : style === "minimal" ? 500 : 700} ${size}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  const lines = wrapWords(style === "bold" ? raw.toUpperCase() : raw, (line) => ctx.measureText(line).width <= w - 68);
  const lineHeight = Math.round(size * 1.25);
  const boxH = lines.length * lineHeight + 14;
  const boxW = Math.min(w - 32, Math.max(...lines.map((line) => ctx.measureText(line).width)) + 36);
  const at = { top: 0.16, center: 0.5, bottom: 0.84 }[caption?.position ?? "bottom"] * h;
  const top = Math.min(h - boxH - 12, Math.max(12, at - boxH / 2));
  if (caption?.bgPill !== false) {
    ctx.fillStyle = style === "highlight" ? "#1f6df0" : style === "minimal" ? "rgba(15, 17, 24, 0.55)" : "rgba(0, 0, 0, 0.78)";
    ctx.fillRect((w - boxW) / 2, top, boxW, boxH);
  } else {
    ctx.shadowColor = "rgba(0, 0, 0, 0.92)";
    ctx.shadowBlur = 6;
  }
  ctx.fillStyle = STAGE.text;
  lines.forEach((line, i) => ctx.fillText(line, w / 2, top + 7 + lineHeight * i + size * 0.98, w - 48));
}

export function drawReelFrame(ctx: CanvasRenderingContext2D, frame: ReelFrame): void {
  const { width: w, height: h } = reelFrameSize(frame.aspect);
  ctx.fillStyle = frame.active?.clip.backdropColor ?? STAGE.backdrop;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  if (frame.active) applyTransition(ctx, frame.active, w, h);
  drawMedia(ctx, frame, w, h);
  ctx.restore();
  ctx.save();
  drawCaption(ctx, frame, w, h);
  ctx.restore();
}
