import { classifySwipe, createSwipeTracker, gestureIntent, type GestureAction } from "./ios-gestures.ts";

// Gesture model restored from the v1 shell (frontend/slices/appshell/components/home-indicator.tsx):
// swipe up = home, swipe up and hold = app switcher, swipe left/right = previous/next window,
// swipe down from the top safe area = Control Center. One Pointer Events path serves touch,
// pen and mouse. Direction and threshold arithmetic lives in ./ios-gestures.ts; this module
// owns the pointer bookkeeping for the surfaces IosHomeScreen wires (status bar, sheet stage,
// home indicator) and hands the finished action back through `onAction`.
export type GestureSurfaceOptions = { vertical: boolean; horizontal: boolean; topEdge?: boolean; pill?: boolean; homeSpace?: boolean };

export interface IosGestureSurface {
  begin(event: PointerEvent, options: GestureSurfaceOptions): void;
  move(event: PointerEvent): void;
  end(event: PointerEvent): void;
  cancel(event: PointerEvent): void;
  /** Click path of the home indicator, kept for keyboard and assistive tech. */
  homeClick(): void;
  /** True while the pill is being dragged vertically (never under reduced motion). */
  readonly dragging: boolean;
  readonly searchReady: boolean;
  destroy(): void;
}

const INTERACTIVE = "button, a, select, input, textarea, [role='button'], [role='menuitem']";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  return (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
    || document.documentElement.dataset.reducedMotion === "true"
  );
}

export function createIosGestureSurface(options: {
  onAction: (action: GestureAction) => void;
  onHome: () => void;
  fallbackWidth: () => number;
}): IosGestureSurface {
  let indicatorDrag = $state(false);
  let searchReady = $state(false);
  let gestureHandledAt = 0;
  let activeGesture: {
    pointerId: number;
    el: HTMLElement;
    vertical: boolean;
    horizontal: boolean;
    pill: boolean;
    homeSpace: boolean;
    width: number;
    height: number;
    claimed: boolean;
  } | null = null;
  const swipe = createSwipeTracker();

  function surfaceSize(el: HTMLElement): { width: number; height: number } {
    const rect = el.getBoundingClientRect();
    return { width: rect.width || options.fallbackWidth(), height: rect.height || window.innerHeight };
  }

  // A mouse can leave the surface before the gesture is claimed, which would otherwise
  // leave a stale gesture blocking the next one. Window listeners always finish it.
  function escape(event: KeyboardEvent) {
    if (event.key === "Escape" && !event.isComposing) release();
  }

  function detachWindowFinish() {
    if (typeof window === "undefined") return;
    window.removeEventListener("blur", release);
    window.removeEventListener("keydown", escape);
    document.removeEventListener("visibilitychange", release);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", cancel);
  }

  function attachWindowFinish() {
    window.addEventListener("blur", release);
    window.addEventListener("keydown", escape);
    document.addEventListener("visibilitychange", release);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
  }

  function begin(event: PointerEvent, surface: GestureSurfaceOptions) {
    if (activeGesture || event.isPrimary === false) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const el = event.currentTarget as HTMLElement;
    if (!(el instanceof HTMLElement)) return;
    // A control inside the surface keeps its own pointer behaviour; only the surface
    // itself (or a non-interactive child of it) starts a gesture.
    const control = (event.target as Element | null)?.closest?.(INTERACTIVE);
    if (control && control !== el) return;
    const { width, height } = surfaceSize(el);
    activeGesture = {
      pointerId: event.pointerId,
      el,
      vertical: surface.vertical,
      horizontal: surface.horizontal,
      pill: Boolean(surface.pill),
      homeSpace: Boolean(surface.homeSpace), width, height,
      claimed: false,
    };
    swipe.start(
      { x: event.clientX, y: event.clientY },
      { width, height, fromTopEdge: Boolean(surface.topEdge), fromHomeSpace: surface.homeSpace, allowVertical: surface.vertical, allowHorizontal: surface.horizontal },
    );
    attachWindowFinish();
  }

  function move(event: PointerEvent) {
    const gesture = activeGesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    swipe.move({ x: event.clientX, y: event.clientY });
    const origin = swipe.origin;
    if (!origin) return;
    if (gesture.homeSpace) {
      searchReady = classifySwipe({
        dx: event.clientX - origin.x, dy: event.clientY - origin.y, holdMs: 0,
        width: gesture.width, height: gesture.height, fromHomeSpace: true, fromTopEdge: false,
      }) === "spotlight";
    }
    if (gesture.claimed) return;
    const intent = gestureIntent(event.clientX - origin.x, event.clientY - origin.y);
    if (!intent) return;
    const claimedBySurface =
      (intent === "horizontal" && gesture.horizontal) || (intent === "vertical" && gesture.vertical);
    if (!claimedBySurface) {
      // The surface does not own this axis, so release it to the page scroll.
      release();
      return;
    }
    gesture.claimed = true;
    gesture.el.setPointerCapture?.(event.pointerId);
    if (gesture.pill && intent === "vertical" && !prefersReducedMotion()) indicatorDrag = true;
  }

  function end(event: PointerEvent) {
    const gesture = activeGesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (!gesture.el.isConnected || (gesture.homeSpace && gesture.el.closest('[hidden], [inert]'))) {
      release();
      return;
    }
    const action = gesture.claimed ? swipe.end({ x: event.clientX, y: event.clientY }) : null;
    const claimed = gesture.claimed && gesture.pill;
    release();
    if (action) {
      // The browser still emits a click after pointerup. Remember that the gesture
      // already produced its action so the click does not run it a second time.
      if (claimed) gestureHandledAt = Date.now();
      options.onAction(action);
      return;
    }
    if (claimed) gestureHandledAt = Date.now();
  }

  // Click stays for keyboard and assistive tech; a completed swipe only suppresses
  // the synthetic click the pointer stream emits right after it.
  function homeClick() {
    if (Date.now() - gestureHandledAt < 400) {
      gestureHandledAt = 0;
      return;
    }
    options.onHome();
  }

  function cancel(event: PointerEvent) {
    if (!activeGesture || activeGesture.pointerId !== event.pointerId) return;
    release();
  }

  function release() {
    detachWindowFinish();
    if (activeGesture?.el.hasPointerCapture?.(activeGesture.pointerId)) {
      activeGesture.el.releasePointerCapture?.(activeGesture.pointerId);
    }
    swipe.cancel();
    activeGesture = null;
    indicatorDrag = false;
    searchReady = false;
  }

  return {
    begin,
    move,
    end,
    cancel,
    homeClick,
    get dragging() { return indicatorDrag; },
    get searchReady() { return searchReady; },
    destroy: release,
  };
}
