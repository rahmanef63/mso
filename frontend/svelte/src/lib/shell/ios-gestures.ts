// Direction and threshold arithmetic for the iOS shell swipe gestures.
// Pure functions and a small state machine: no DOM, no timers, no Svelte imports.
// IosHomeScreen.svelte owns the Pointer Events plumbing and calls into this module,
// so the same thresholds drive touch, pen and mouse.

export type GestureAction =
  | "home"
  | "app-switcher"
  | "previous-window"
  | "next-window"
  | "spotlight"
  | "control-center";

export interface GesturePoint {
  x: number;
  y: number;
}

export interface SwipeThresholds {
  /** Minimum upward travel for the home / app switcher gesture. */
  up: number;
  /** Minimum downward travel from the top safe area for Control Center. */
  down: number;
  /** Minimum horizontal travel for the previous / next window gesture. */
  horizontal: number;
  /** How long the pointer must rest after travelling before release counts as a hold. */
  hold: number;
}

/** Rest duration that turns "swipe up" into "swipe up and hold" (app switcher). */
export const HOLD_MS = 260;
/** Movement below this is treated as "still holding", not as continued travel. */
export const HOLD_TOLERANCE_PX = 18;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function swipeThresholds(width: number, height: number): SwipeThresholds {
  const w = Number.isFinite(width) && width > 0 ? width : 390;
  const h = Number.isFinite(height) && height > 0 ? height : 844;
  return {
    up: clamp(h * 0.06, 42, 96),
    down: clamp(h * 0.08, 56, 120),
    horizontal: clamp(w * 0.2, 56, 160),
    hold: HOLD_MS,
  };
}

export interface SwipeSample {
  dx: number;
  dy: number;
  /** Time the pointer rested at its final position before release. */
  holdMs: number;
  fromTopEdge: boolean;
  fromHomeSpace?: boolean;
  width: number;
  height: number;
  /** Vertical swipes are only claimed on surfaces that own them (edge strips). */
  allowVertical?: boolean;
  allowHorizontal?: boolean;
}

export function classifySwipe(sample: SwipeSample): GestureAction | null {
  const { dx, dy, holdMs, fromTopEdge, width, height } = sample;
  const allowVertical = sample.allowVertical ?? true;
  const allowHorizontal = sample.allowHorizontal ?? true;
  const t = swipeThresholds(width, height);
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);

  if (sample.fromHomeSpace && !fromTopEdge) {
    return allowVertical && dy >= t.down && dy > adx * 1.4 ? "spotlight" : null;
  }
  if (allowVertical && dy <= -t.up && adx <= ady * 0.8) {
    return holdMs >= t.hold ? "app-switcher" : "home";
  }
  if (allowHorizontal && adx >= t.horizontal && adx > ady * 1.4) {
    return dx > 0 ? "previous-window" : "next-window";
  }
  if (allowVertical && fromTopEdge && dy >= t.down && ady > adx * 1.4) {
    return "control-center";
  }
  return null;
}

export interface SwipeTrackerOptions {
  width: number;
  height: number;
  fromTopEdge: boolean;
  fromHomeSpace?: boolean;
  allowVertical?: boolean;
  allowHorizontal?: boolean;
}

export interface SwipeTracker {
  readonly active: boolean;
  readonly origin: GesturePoint | null;
  start(point: GesturePoint, options: SwipeTrackerOptions): void;
  move(point: GesturePoint): void;
  end(point: GesturePoint): GestureAction | null;
  cancel(): void;
}

/**
 * Next focus target when the shell cycles windows by horizontal swipe.
 * Order follows the store order (oldest first); `direction` is the swipe direction,
 * so a right swipe ("previous") walks the list backwards and wraps around.
 */
export function cycleWindowId(
  order: readonly string[],
  focusedId: string | null,
  direction: "previous-window" | "next-window",
): string | null {
  if (order.length === 0) return null;
  if (order.length === 1) return order[0];
  const current = focusedId ? order.indexOf(focusedId) : -1;
  if (current < 0) return order[0];
  const step = direction === "previous-window" ? -1 : 1;
  const next = (current + step + order.length) % order.length;
  return order[next] ?? null;
}

/** Travel that makes a pointer gesture directional enough to claim it. */
export const CLAIM_THRESHOLD_PX = 10;

/** Dominant axis of a gesture, or null while the pointer is still a tap. */
export function gestureIntent(
  dx: number,
  dy: number,
  threshold = CLAIM_THRESHOLD_PX,
): "horizontal" | "vertical" | null {
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  if (Math.max(adx, ady) < threshold) return null;
  return adx > ady ? "horizontal" : "vertical";
}

/** Default clock. Pass a stub in tests. */
function defaultClock(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/**
 * Tracks one pointer gesture. `move` re-anchors whenever the pointer leaves the hold
 * tolerance, so `holdMs` at release is the time the pointer actually rested in place.
 */
export function createSwipeTracker(now: () => number = defaultClock): SwipeTracker {
  let origin: GesturePoint | null = null;
  let anchor: GesturePoint | null = null;
  let anchorAt = 0;
  let options: SwipeTrackerOptions = { width: 0, height: 0, fromTopEdge: false };

  const reset = () => {
    origin = null;
    anchor = null;
    anchorAt = 0;
  };

  return {
    get active() {
      return origin !== null;
    },
    get origin() {
      return origin ? { ...origin } : null;
    },
    start(point, next) {
      origin = { x: point.x, y: point.y };
      anchor = { x: point.x, y: point.y };
      anchorAt = now();
      options = next;
    },
    move(point) {
      if (!origin || !anchor) return;
      if (Math.hypot(point.x - anchor.x, point.y - anchor.y) >= HOLD_TOLERANCE_PX) {
        anchor = { x: point.x, y: point.y };
        anchorAt = now();
      }
    },
    end(point) {
      if (!origin) return null;
      const at = now();
      const restingOn = anchor ?? origin;
      const moved = Math.hypot(point.x - restingOn.x, point.y - restingOn.y) >= HOLD_TOLERANCE_PX;
      const holdMs = moved ? 0 : at - anchorAt;
      const action = classifySwipe({
        dx: point.x - origin.x,
        dy: point.y - origin.y,
        holdMs,
        fromTopEdge: options.fromTopEdge,
        fromHomeSpace: options.fromHomeSpace,
        width: options.width,
        height: options.height,
        allowVertical: options.allowVertical,
        allowHorizontal: options.allowHorizontal,
      });
      reset();
      return action;
    },
    cancel() {
      reset();
    },
  };
}
