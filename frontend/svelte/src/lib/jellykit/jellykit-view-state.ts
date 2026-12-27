import { getWinState, setWinState } from "../shell/window-feature-state.ts";
import { isJellykitViewId } from "./jellykit-catalog.ts";
import type { JellykitViewId, JellykitWindowBucket } from "./jellykit-types.ts";

const STATE_KEY = "jellykit.view";

const APP_FIXED_VIEW: Readonly<Record<string, JellykitViewId>> = {
  "jellykit-pdf": "pdf",
  "jellykit-images": "images",
  "jellykit-video": "video",
  "jellykit-audio": "audio",
  "jellykit-developer": "developer",
};

export function fixedViewForApp(appId: string): JellykitViewId | null {
  return Object.hasOwn(APP_FIXED_VIEW, appId) ? APP_FIXED_VIEW[appId] : null;
}

export function parseInitialJellykitView(
  appId: string,
  payload: unknown,
): JellykitViewId | null {
  const fixed = fixedViewForApp(appId);
  if (fixed) return fixed;
  const raw = typeof payload === "string"
    ? payload
    : payload !== null && typeof payload === "object" && "category" in payload
      ? (payload as { category?: unknown }).category
      : null;
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^\/+|\/+$/g, "").toLowerCase();
  return isJellykitViewId(cleaned) ? cleaned : null;
}

export function readJellykitWinState(
  winId: string | undefined,
  fallbackView: JellykitViewId | null,
): JellykitWindowBucket {
  return getWinState<JellykitWindowBucket>(winId, STATE_KEY + ":" + (fallbackView ?? "hub"), {
    activeView: fallbackView,
    query: "",
    selectedSlug: null,
  });
}

export function writeJellykitWinState(
  winId: string | undefined,
  bucket: JellykitWindowBucket,
): void {
  setWinState(winId, STATE_KEY + ":" + (bucket.activeView ?? "hub"), bucket);
}

export function nextKeyboardIndex(
  current: number,
  length: number,
  key: string,
): number | null {
  if (length <= 0) return null;
  if (key === "ArrowDown") return current < 0 ? 0 : (current + 1) % length;
  if (key === "ArrowUp") return current < 0 ? length - 1 : (current - 1 + length) % length;
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  return null;
}
