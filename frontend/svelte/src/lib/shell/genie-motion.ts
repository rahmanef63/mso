import type { ShellLayoutState, WindowState } from "./window-store.ts";
import { isDockPosition, smoothstepFalloff, type DockPosition } from "./dock-physics.ts";

type Box = Pick<DOMRect, "left" | "top" | "width" | "height">;
type Slot = { edge: DockPosition; box: Box };

function smooth(value: number) {
  return 1 - smoothstepFalloff(Math.max(0, value));
}

export function changedWindow(before: ShellLayoutState, after: ShellLayoutState) {
  let changed: WindowState | undefined;
  for (const id of after.order) {
    const prev = before.windows[id], next = after.windows[id];
    if (!prev || !next || prev.minimized === next.minimized) continue;
    if (changed) return; // Minimize All stays instant.
    changed = next;
  }
  return changed;
}

// Work in coordinates pointing towards the dock. The far edge stays wide
// while the near edge bends first.
export function genieFrames(frame: Box, { edge, box }: Slot): Keyframe[] {
  const side = edge !== "bottom", sign = edge === "left" ? 1 : -1;
  const span = side ? frame.height : frame.width;
  const length = side ? frame.width : frame.height;
  const dx = box.left + box.width / 2 - frame.left - frame.width / 2;
  const dy = box.top + box.height / 2 - frame.top - frame.height / 2;
  const across = side ? sign * dy : dx;
  const distance = length / 2 + (side ? -sign * dx : dy);
  if (distance <= 0 || span <= 0 || length <= 0 || box.width <= 0 || box.height <= 0) return [];
  const tip = Math.min(1, (side ? box.height : box.width) * 0.76 / span);
  const origin = side ? (sign > 0 ? "right center" : "left center") : "center top";
  return Array.from({ length: 31 }, (_, i) => {
    const t = i / 30;
    const bend = smooth(t / 0.56);
    const slide = Math.max(0, (t - 0.18) / 0.82) ** 1.65;
    const follow = smooth(slide);
    const width = 1 - (1 - tip) * follow;
    const reach = length + (distance - length) * bend - distance * slide;
    const pinch = bend * (1 - tip / width);
    const start = across * follow;
    const depth = Math.max(0.001, reach / length);
    const shift = (bend - follow) * across;
    const room = span * width * pinch / 2;
    // Keep the landing point inside the image. Only shear when a dock icon
    // sits beyond the window, so toolbars don't stretch across the screen.
    const shear = shift - Math.max(-room, Math.min(room, shift));
    const position = side ? `${-sign * distance * slide}px,${sign * start}px` : `${start}px,${distance * slide}px`;
    const matrix = side ? [depth, -shear / length, 0, width] : [width, 0, shear / length, depth];
    const center = 50 + (shift - shear) * 100 / (width * span);
    const half = 50 * (1 - pinch);
    const point = (u: number, v: number) => {
      const x = side ? (sign > 0 ? 100 - v : v) : u;
      const y = side ? (sign > 0 ? u : 100 - u) : v;
      return `${x.toFixed(2)}% ${y.toFixed(2)}%`;
    };
    const left: string[] = [], right: string[] = [];
    for (let j = 0; j <= 24; j++) {
      const v = j / 24;
      const curve = smooth(v);
      left.push(point((center - half) * curve, 100 * v));
      right.unshift(point(100 - (100 - center - half) * curve, 100 * v));
    }
    return {
      transformOrigin: origin,
      transform: `translate(${position}) matrix(${matrix.join(",")},0,0)`,
      clipPath: `polygon(${[...left, ...right].join(",")})`,
      opacity: smooth((1 - t) / 0.11),
    };
  });
}

function target(frame: HTMLElement, win: WindowState): Slot | undefined {
  const workspace = frame.closest(".workspace");
  const slot = workspace?.querySelector(`[data-dock-windows~="${CSS.escape(win.id)}"]`)
    ?? workspace?.querySelector(`[data-taskbar-app="${CSS.escape(win.app)}"]`)
    ?? workspace?.querySelector("[data-taskbar-overflow]");
  if (!slot) return;
  const dock = slot.closest<HTMLElement>("[data-dock-position]");
  const position = dock?.dataset.dockPosition;
  const edge = isDockPosition(position) ? position : "bottom";
  const box = slot.getBoundingClientRect();
  if (!box.width || !box.height) return;
  if (dock?.dataset.dockHidden !== "true") return { edge, box };

  // An auto-hidden dock keeps its slot spacing but rests outside the viewport.
  const { width, height } = box;
  const left = edge === "bottom" ? box.left : (edge === "left" ? 0 : window.innerWidth) - width / 2;
  const top = edge === "bottom" ? window.innerHeight - height / 2 : box.top;
  return { edge, box: { left, top, width, height } };
}

export function createDockMotion() {
  let stop: (() => void) | undefined;
  function cancel() { stop?.(); }

  function update(before: ShellLayoutState, after: ShellLayoutState) {
    const win = changedWindow(before, after);
    if (!win) {
      if (before.focused !== after.focused || before.order.length !== after.order.length) cancel();
      return;
    }
    cancel();
    const root = document.documentElement;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    if (!document.startViewTransition || !window.KeyframeEffect || !("pseudoElement" in KeyframeEffect.prototype)) return;
    if (reduce.matches || root.dataset.reducedMotion === "true" || document.hidden) return;
    const frame = document.querySelector<HTMLElement>(`.win-frame[data-win-id="${CSS.escape(win.id)}"]`);
    if (frame) capture(frame, win, reduce);
  }

  function capture(frame: HTMLElement, win: WindowState, reduce: MediaQueryList) {
    const root = document.documentElement;
    const hiding = win.minimized;
    const from = hiding ? frame.getBoundingClientRect() : undefined;
    const slot = hiding ? undefined : target(frame, win);
    if (!hiding && !slot) return;

    // Keep only the outgoing or incoming window in the browser compositor.
    // The store and URL update synchronously, even when capture is skipped.
    let animation: Animation | undefined;
    let transition: ViewTransition;
    root.dataset.dockMotion = "";
    frame.dataset.genie = hiding ? "out" : "in";
    stop = abort;
    try {
      transition = document.startViewTransition(() => {
        if (stop === abort) frame.dataset.genie = "captured";
      });
    } catch {
      release();
      return;
    }

    function release() {
      if (stop !== abort) return;
      stop = undefined;
      animation?.cancel();
      delete frame.dataset.genie;
      delete root.dataset.dockMotion;
      window.removeEventListener("resize", abort);
      document.removeEventListener("visibilitychange", abort);
      reduce.removeEventListener("change", abort);
    }

    function abort() {
      transition.skipTransition();
      release();
    }
    window.addEventListener("resize", abort);
    document.addEventListener("visibilitychange", abort);
    reduce.addEventListener("change", abort);
    void transition.finished.then(release, release);
    void transition.ready.then(() => {
      if (stop !== abort) return;
      const anchor = slot ?? target(frame, win);
      if (!anchor || !frame.isConnected) return abort();
      const frames = genieFrames(from ?? frame.getBoundingClientRect(), anchor);
      if (!frames.length) return abort();
      const pseudoElement = hiding ? "::view-transition-old(mso-window)" : "::view-transition-new(mso-window)";
      animation = root.animate(frames, {
        pseudoElement, duration: hiding ? 530 : 420, fill: "both", direction: hiding ? "normal" : "reverse",
      });
    }).catch(abort);
  }
  return { update, cancel };
}
