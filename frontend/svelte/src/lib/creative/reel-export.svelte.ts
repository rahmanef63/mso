import type { ActiveTimelineClip, ReelCaption, ReelProjectState } from "./reel-model.ts";
import { buildStoryboardExport } from "./reel-ops.ts";
import { reelVideoExtension, renderReel } from "./reel-render.ts";
import { captureStageSnapshot, downloadBlob, downloadJsonFile, slugifyFilename } from "./reel-snapshot.ts";

export type ReelNotice = { tone: "ok" | "error"; text: string } | null;
type Stage = { active: ActiveTimelineClip | null; caption: ReelCaption | null; timeLabel: string; mediaEl: HTMLImageElement | HTMLVideoElement | null };

/** The three ways out of the editor: a video, one frame, or the storyboard. */
export function createReelExport(project: () => ReelProjectState, notify: (notice: ReelNotice) => void) {
  let percent = $state<number | null>(null);
  let run: AbortController | null = null;

  return {
    /** Percent of the running video export, or null when none runs. */
    get percent() { return percent; },
    cancel() { run?.abort(); },
    async video() {
      if (run) return;
      const mine = run = new AbortController();
      notify(null);
      percent = 0;
      try {
        const reel = $state.snapshot(project()) as ReelProjectState;
        const video = await renderReel(reel, (next) => { percent = next; }, mine.signal);
        const filename = `${slugifyFilename(reel.title, "reel")}.${reelVideoExtension(video.type)}`;
        downloadBlob(filename, video);
        notify({ tone: "ok", text: `Exported ${filename}.` });
      } catch (cause) {
        notify(mine.signal.aborted ? { tone: "ok", text: "Export canceled." }
          : { tone: "error", text: cause instanceof Error ? cause.message : "Could not export the video." });
      } finally {
        run = null;
        percent = null;
      }
    },
    json() {
      const filename = `${slugifyFilename(project().title, "reel")}-storyboard.json`;
      const ok = downloadJsonFile(filename, buildStoryboardExport(project()));
      notify(ok ? { tone: "ok", text: `Exported ${filename}.` }
        : { tone: "error", text: "JSON export is unavailable in this environment." });
    },
    frame(stage: Stage) {
      const res = captureStageSnapshot({ title: project().title, aspect: project().aspect, ...stage });
      notify({ tone: res.ok ? "ok" : "error", text: res.message });
    },
  };
}
