/**
 * Window and document visibility helpers for gating background polling.
 *
 * `WindowFrame.svelte` provides a reactive `isWindowVisible` getter via Svelte context so
 * any mounted feature inside a minimized (or backgrounded mobile) window pauses its
 * polling timers automatically alongside `document.visibilityState`.
 */

import { getContext, setContext } from "svelte";

const WINDOW_VISIBILITY_KEY = Symbol("mso:window-visibility");

export type WindowVisibilityContext = {
  /** Reactive getter returning true while the owning window frame is visible. */
  readonly isWindowVisible: () => boolean;
};

export function setWindowVisibilityContext(isWindowVisible: () => boolean): void {
  setContext<WindowVisibilityContext>(WINDOW_VISIBILITY_KEY, { isWindowVisible });
}

export function getWindowVisibilityContext(): WindowVisibilityContext | null {
  try {
    return getContext<WindowVisibilityContext | undefined>(WINDOW_VISIBILITY_KEY) ?? null;
  } catch {
    return null;
  }
}

export function isDocumentVisible(): boolean {
  return typeof document === "undefined" || (!document.hidden && document.visibilityState !== "hidden");
}

export function isSurfacePollable(windowVisible = true, docVisible = isDocumentVisible()): boolean {
  return Boolean(windowVisible && docVisible);
}

export type VisibilityPollerOptions = {
  intervalMs: number;
  onTick: () => void;
  isWindowVisible?: () => boolean;
  isDocVisible?: () => boolean;
  addVisibilityListener?: (onChange: () => void) => () => void;
  tickOnResume?: boolean;
};

const defaultAddVisListener = (onChange: () => void): (() => void) => {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
};

export function createVisibilityPoller(options: VisibilityPollerOptions) {
  const intervalMs = Math.max(250, options.intervalMs);
  const isWindowVisible = options.isWindowVisible ?? (() => true);
  const isDocVisible = options.isDocVisible ?? isDocumentVisible;
  const addVis = options.addVisibilityListener ?? defaultAddVisListener;
  const tickOnResume = options.tickOnResume ?? false;

  let timer: ReturnType<typeof setInterval> | null = null;
  let removeVis: (() => void) | null = null;
  let running = false;
  let wasVisible = false;

  const canPoll = () => running && isSurfacePollable(isWindowVisible(), isDocVisible());

  function clearTimer() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  function sync(fromResume = false) {
    const visibleNow = canPoll();
    if (!visibleNow) {
      clearTimer();
      wasVisible = false;
      return;
    }
    const resumed = fromResume && !wasVisible;
    wasVisible = true;
    if (resumed && tickOnResume) options.onTick();
    if (timer === null) {
      timer = setInterval(() => {
        if (!canPoll()) {
          clearTimer();
          wasVisible = false;
          return;
        }
        options.onTick();
      }, intervalMs);
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      removeVis = addVis(() => sync(true));
      sync(false);
    },
    syncVisibility(fromResume = true) {
      if (running) sync(fromResume);
    },
    isTimerActive: () => timer !== null,
    stop() {
      running = false;
      wasVisible = false;
      clearTimer();
      if (removeVis) {
        removeVis();
        removeVis = null;
      }
    },
  };
}
