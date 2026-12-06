/**
 * Pure, DOM-free dock physics and visibility geometry for MSO desktop shells.
 *
 * Elastic smoothstep magnification and critically damped spring math are adapted
 * from crafter-station/Muelle (`crates/muelle-core/src/{magnify,spring}.rs`, MIT License).
 */

import type { WindowState } from "./window-store.ts";

export const DOCK_POSITIONS = ["bottom", "left", "right"] as const;
export type DockPosition = (typeof DOCK_POSITIONS)[number];

export const DOCK_VISIBILITY_MODES = ["always", "auto", "smart"] as const;
export type DockVisibility = (typeof DOCK_VISIBILITY_MODES)[number];

export function isDockPosition(value: unknown): value is DockPosition {
  return typeof value === "string" && (DOCK_POSITIONS as readonly string[]).includes(value);
}

export function isDockVisibility(value: unknown): value is DockVisibility {
  return typeof value === "string" && (DOCK_VISIBILITY_MODES as readonly string[]).includes(value);
}

export type SpringState = {
  value: number;
  velocity: number;
  target: number;
  /** Angular frequency in rad/s; completes in roughly 6 / omega seconds. */
  omega: number;
};

const REST_DISTANCE = 0.001;
const REST_VELOCITY = 0.01;

export function createSpring(initial: number, omega = 28): SpringState {
  return { value: initial, velocity: 0, target: initial, omega };
}

export function isSpringSettled(spring: SpringState): boolean {
  return spring.value === spring.target && spring.velocity === 0;
}

/** Exact analytical critically-damped spring step: frame-rate independent, zero overshoot. */
export function stepSpring(spring: SpringState, dtSec: number): SpringState {
  const dt = Math.max(0, Math.min(0.1, Number.isFinite(dtSec) ? dtSec : 0));
  if (dt === 0 || isSpringSettled(spring)) return spring;
  const distance = spring.value - spring.target;
  const c = spring.velocity + spring.omega * distance;
  const decay = Math.exp(-spring.omega * dt);
  const nextOffset = (distance + c * dt) * decay;
  const nextVelocity = (c - spring.omega * (distance + c * dt)) * decay;
  if (Math.abs(nextOffset) < REST_DISTANCE && Math.abs(nextVelocity) < REST_VELOCITY) {
    return { ...spring, value: spring.target, velocity: 0 };
  }
  return { ...spring, value: spring.target + nextOffset, velocity: nextVelocity };
}

/** Inverted smoothstep falloff: 1 at cursor (d = 0), 0 at |d| >= 1. */
export function smoothstepFalloff(d: number): number {
  const u = Math.min(1, Math.abs(d));
  return 1 - 3 * u * u + 2 * u * u * u;
}

/** Closed-form integral of smoothstepFalloff from 0 to u, odd and clamped at +/-0.5. */
export function smoothstepFalloffIntegral(u: number): number {
  const d = Math.min(1, Math.abs(u));
  const area = d - d * d * d + (d * d * d * d) / 2;
  return u < 0 ? -area : area;
}

export type DockSlotInput = {
  isSeparator: boolean;
  restSize: number;
};

export type MagnifyOptions = {
  gap: number;
  range: number;
  maxScale: number;
  /** 0 = resting, 1 = full magnification (typically driven by a SpringState). */
  amount: number;
};

export type MagnifiedSlot = {
  size: number;
  scale: number;
  offset: number;
};

/**
 * Computes continuous elastic slot sizes along the dock primary axis so adjacent
 * icons expand smoothly without jumps or overlap.
 */
export function magnifySlots(
  slots: readonly DockSlotInput[],
  cursorPos: number | null,
  options: MagnifyOptions,
): MagnifiedSlot[] {
  const count = slots.length;
  if (count === 0) return [];
  const gap = Math.max(0, options.gap);
  const amount = Math.max(0, Math.min(1, Number.isFinite(options.amount) ? options.amount : 0));
  const maxScale = Math.max(1, options.maxScale);
  const strength = cursorPos === null ? 0 : (maxScale - 1) * amount;
  const range = Math.max(1, options.range);

  let cursor = 0;
  const centers: number[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const size = slots[i].restSize;
    centers[i] = cursor + size / 2;
    cursor += size + (i < count - 1 ? gap : 0);
  }
  const restTotal = cursor;

  if (strength <= 0 || cursorPos === null || !Number.isFinite(cursorPos)) {
    return slots.map((slot, i) => ({
      size: slot.restSize,
      scale: 1,
      offset: centers[i] - restTotal / 2,
    }));
  }

  const shiftOf = (x: number) => strength * range * smoothstepFalloffIntegral((x - cursorPos) / range);
  const centering = -(shiftOf(0) + shiftOf(restTotal)) / 2;

  return slots.map((slot, i) => {
    const center = centers[i];
    const scale = slot.isSeparator ? 1 : 1 + strength * smoothstepFalloff((center - cursorPos) / range);
    return {
      size: slot.restSize * scale,
      scale,
      offset: center + shiftOf(center) + centering - restTotal / 2,
    };
  });
}

export type Rect2D = { left: number; top: number; right: number; bottom: number };

export function rectsOverlap(a: Rect2D, b: Rect2D): boolean {
  return a.left < a.right && a.top < a.bottom
    && b.left < b.right && b.top < b.bottom
    && a.left < b.right && b.left < a.right
    && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Estimates the dock footprint in desktop work-area coordinates (section-relative,
 * below the menu bar) so smart-hide can detect overlap with open windows.
 */
export function computeDockFootprint(args: {
  position: DockPosition;
  stageWidth: number;
  stageHeight: number;
  dockLength: number;
  dockThickness: number;
  edgeInset?: number;
}): Rect2D {
  const inset = args.edgeInset ?? 8;
  const w = Math.max(0, args.stageWidth);
  const h = Math.max(0, args.stageHeight);
  const len = Math.max(0, args.dockLength);
  const thick = Math.max(0, args.dockThickness);

  if (args.position === "left") {
    const top = Math.max(inset, (h - len) / 2);
    return { left: inset, top, right: inset + thick, bottom: Math.min(h - inset, top + len) };
  }
  if (args.position === "right") {
    const top = Math.max(inset, (h - len) / 2);
    return { left: Math.max(0, w - inset - thick), top, right: Math.max(0, w - inset), bottom: Math.min(h - inset, top + len) };
  }
  const left = Math.max(inset, (w - len) / 2);
  return { left, top: Math.max(0, h - inset - thick), right: Math.min(w - inset, left + len), bottom: Math.max(0, h - inset) };
}

/** Returns true when any visible (non-minimized) window reaches into the dock footprint. */
export function isDockOccludedByWindows(
  windows: readonly WindowState[],
  dockRect: Rect2D,
): boolean {
  for (const win of windows) {
    if (win.minimized) continue;
    if (win.maximized) return true;
    const winRect: Rect2D = {
      left: win.x,
      top: win.y,
      right: win.x + win.w,
      bottom: win.y + win.h,
    };
    if (rectsOverlap(winRect, dockRect)) return true;
  }
  return false;
}
