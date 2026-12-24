// Records the timeline to a video file in the browser. One real-time pass: the canvas
// and the mixed audio go through MediaRecorder, so memory stays flat for long clips.
import { classifyMediaKind, isSafeHttpUrl, resolveRawMediaUrl } from "../media/media-api.ts";
import { drawReelFrame } from "./reel-frame.ts";
import { formatTimecodePrecise, getAspectPreset, totalTimelineDuration, type ReelProjectState, type ReelTimelineClip } from "./reel-model.ts";
import { resolveActiveCaptions, resolveTimelineClipAtTime } from "./reel-ops.ts";

const TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
const LOAD_TIMEOUT_MS = 15_000;

type Media = HTMLImageElement | HTMLVideoElement;

export function reelVideoType(supported: (type: string) => boolean): string | null {
  return TYPES.find(supported) ?? null;
}

export function reelVideoExtension(type: string): string {
  return type.startsWith("video/mp4") ? "mp4" : "webm";
}

export function clipSource(clip: ReelTimelineClip): { url: string; kind: "image" | "video"; external: boolean } | null {
  if (clip.externalUrl && isSafeHttpUrl(clip.externalUrl)) return { url: clip.externalUrl, kind: "image", external: true };
  if (!clip.path) return null;
  const kind = classifyMediaKind(clip.path);
  return kind === "image" || kind === "video" ? { url: resolveRawMediaUrl(clip.path), kind, external: false } : null;
}

function settled(target: EventTarget, event: string, start: () => void, problem: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(problem)), LOAD_TIMEOUT_MS);
    target.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
    target.addEventListener("error", () => { clearTimeout(timer); reject(new Error(problem)); }, { once: true });
    start();
  });
}

async function loadClip(clip: ReelTimelineClip): Promise<Media | null> {
  const source = clipSource(clip);
  if (!source) return null;
  if (source.kind === "image") {
    const img = new Image();
    // Without CORS approval the browser would refuse to record the canvas at all.
    if (source.external) img.crossOrigin = "anonymous";
    await settled(img, "load", () => { img.src = source.url; }, source.external
      ? `The site of "${clip.title}" does not let its image be exported. Save it to the host and use that copy.`
      : `Could not load "${clip.title}".`);
    return img;
  }
  const video = document.createElement("video");
  video.playsInline = true;
  video.preload = "auto";
  await settled(video, "loadeddata", () => { video.src = source.url; }, `Could not load "${clip.title}".`);
  if (clip.trimInSec > 0) await settled(video, "seeked", () => { video.currentTime = clip.trimInSec; }, `Could not seek in "${clip.title}".`);
  return video;
}

async function loadMusic(project: ReelProjectState): Promise<HTMLAudioElement | null> {
  const { path, muted, volume } = project.audio;
  if (!path.trim() || muted || volume <= 0) return null;
  const music = new Audio();
  music.preload = "auto";
  music.loop = true;
  await settled(music, "loadeddata", () => { music.src = resolveRawMediaUrl(path); }, "Could not load the background audio.");
  return music;
}

export async function renderReel(project: ReelProjectState, onProgress: (percent: number) => void, signal: AbortSignal): Promise<Blob> {
  const type = typeof MediaRecorder === "undefined" ? null : reelVideoType((t) => MediaRecorder.isTypeSupported(t));
  const total = totalTimelineDuration(project.clips);
  if (!type) throw new Error("This browser cannot record video. Try a current Chrome, Edge or Firefox.");
  if (total <= 0) throw new Error("Add a clip before you export.");

  const { width, height } = getAspectPreset(project.aspect);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  ctx.scale(2, 2);

  const audio = new AudioContext();
  const players: HTMLMediaElement[] = [];
  let stream: MediaStream | null = null;
  try {
    const loaded = await Promise.all(project.clips.map(async (clip) => [clip.id, await loadClip(clip)] as const));
    const media = new Map<string, Media | null>(loaded);
    const music = await loadMusic(project);
    signal.throwIfAborted();
    const mix = audio.createMediaStreamDestination();
    for (const el of [...media.values(), music]) {
      if (!(el instanceof HTMLMediaElement)) continue;
      const gain = audio.createGain();
      gain.gain.value = el === music ? Math.min(1, project.audio.volume / 100) : 1;
      audio.createMediaElementSource(el).connect(gain).connect(mix);
      players.push(el);
    }
    await audio.resume();
    stream = new MediaStream([...canvas.captureStream(project.fps).getVideoTracks(), ...(players.length ? mix.stream.getAudioTracks() : [])]);
    return await record({ project, total, type, ctx, stream, media, music, players, onProgress, signal });
  } finally {
    for (const player of players) { player.pause(); player.removeAttribute("src"); player.load(); }
    stream?.getTracks().forEach((track) => track.stop());
    void audio.close();
  }
}

type Take = {
  project: ReelProjectState; total: number; type: string; ctx: CanvasRenderingContext2D; stream: MediaStream;
  media: Map<string, Media | null>; music: HTMLAudioElement | null; players: HTMLMediaElement[];
  onProgress: (percent: number) => void; signal: AbortSignal;
};

function record({ project, total, type, ctx, stream, media, music, players, onProgress, signal }: Take): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    const chunks: Blob[] = [];
    let elapsed = 0;
    let last = performance.now();
    let frame = 0;
    let problem: unknown = null;

    const end = (error: unknown = null) => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVisibility);
      signal.removeEventListener("abort", onAbort);
      problem ??= error;
      if (recorder.state !== "inactive") recorder.stop();
      else if (problem) reject(problem);
    };
    const onAbort = () => end(signal.reason);
    const play = (el: HTMLMediaElement | null) => { if (el?.paused) void el.play().catch((error: unknown) => { if (!document.hidden && !signal.aborted && !(error instanceof DOMException && error.name === "AbortError")) end(error); }); };

    const tick = (now: number) => {
      elapsed += (now - last) / 1000;
      last = now;
      if (elapsed >= total) return end();
      const active = resolveTimelineClipAtTime(project.clips, elapsed, project.fps);
      const el = active ? media.get(active.clip.id) ?? null : null;
      for (const player of players) if (player !== el && player !== music) player.pause();
      if (el instanceof HTMLVideoElement && !el.ended) play(el);
      play(music);
      try {
        drawReelFrame(ctx, { aspect: project.aspect, active, caption: resolveActiveCaptions(project.captions, elapsed)[0] ?? null, timeLabel: formatTimecodePrecise(elapsed), mediaEl: el });
      } catch (error) { return end(error); }
      onProgress(Math.round((elapsed / total) * 100));
      frame = requestAnimationFrame(tick);
    };
    // A hidden tab gets no animation frames, so hold the take until it is back.
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      if (document.hidden) {
        if (recorder.state === "recording") recorder.pause();
        for (const player of players) player.pause();
      } else {
        if (recorder.state === "paused") recorder.resume();
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };

    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = () => end(new Error("The browser stopped recording."));
    recorder.onstop = () => { if (problem) reject(problem); else resolve(new Blob(chunks, { type: recorder.mimeType || type })); };
    signal.addEventListener("abort", onAbort, { once: true });
    document.addEventListener("visibilitychange", onVisibility);
    recorder.start(1000);
    if (document.hidden) onVisibility();
    else frame = requestAnimationFrame((now) => { last = now; tick(now); });
  });
}
