// Formatting for the data-backed desktop widgets (cpu, mem, disk, net, uptime).
//
// Kept out of the components so the numbers are testable and so a bad value coming back
// from /api/v1/sys/stats renders as a dash instead of "NaN%" on the wallpaper.

import type { SysStats } from "../host-api.ts";
import { WIDGET_META } from "./widget-registry.ts";

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long" });

export function readLocalWidget(id: string, now: Date): WidgetReading | null {
  if (id === "clock") {
    return { value: timeFormat.format(now), detail: "", pct: null };
  }
  if (id === "calendar") {
    return { value: dateFormat.format(now), detail: weekdayFormat.format(now), pct: null };
  }
  return null;
}

export type WidgetReading = {
  /** Big number, already formatted (e.g. "42%", "1.2 GB", "3d 4h"). */
  readonly value: string;
  /** One-word qualifier under it (e.g. "4 cores", "of 16 GB"). */
  readonly detail: string;
  /** 0..100 for a meter, or null when the widget has no meaningful percentage. */
  readonly pct: number | null;
};

const DASH = "n/a";

const bytes = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return DASH;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  // One decimal above KB; whole bytes below it.
  return `${i <= 1 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
};

const pctOf = (used: number, total: number): number | null => {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((used / total) * 100)));
};

function networkRate(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) return DASH;
  return value === 0 ? "0 B/s" : `${bytes(value)}/s`;
}

/** A percentage that never shows NaN: a missing or nonsensical sample reads as a dash. */
export function formatPct(pct: number | null | undefined): string {
  return pct === null || pct === undefined || !Number.isFinite(pct) ? DASH : `${Math.round(pct)}%`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return DASH;
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3_600);
  const m = Math.floor((seconds % 3_600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Reads one widget out of a stats payload. Returns null when that widget has no data,
 *  which the card renders as an empty tile rather than a fake zero. */
export function readWidget(id: string, stats: SysStats | null): WidgetReading | null {
  if (!stats) return null;
  switch (id) {
    case "cpu": {
      const pct = Number.isFinite(stats.cpu?.pct) ? stats.cpu.pct : null;
      return {
        value: formatPct(pct),
        detail: stats.cpu?.cores ? `${stats.cpu.cores} cores` : "",
        pct,
      };
    }
    case "mem": {
      const used = stats.mem?.used ?? 0;
      const total = stats.mem?.total ?? 0;
      const pct = pctOf(used, total);
      return { value: formatPct(pct), detail: total > 0 ? `${bytes(used)} of ${bytes(total)}` : "", pct };
    }
    case "disk": {
      const used = stats.disk?.used ?? 0;
      const total = stats.disk?.total ?? 0;
      const pct = pctOf(used, total);
      return { value: formatPct(pct), detail: total > 0 ? `${bytes(used)} of ${bytes(total)}` : "", pct };
    }
    case "net": {
      // Network has no total, so a meter would be a lie. Use rates from the sampled interval.
      const rx = stats.net?.rx;
      const tx = stats.net?.tx;
      if (rx === undefined && tx === undefined) return null;
      return { value: `↓ ${networkRate(rx)}`, detail: `↑ ${networkRate(tx)}`, pct: null };
    }
    case "uptime":
      return { value: formatDuration(stats.uptime), detail: "since boot", pct: null };
    default:
      return null;
  }
}

/** Title for a widget id, used by the card header and the picker. */
export function widgetTitle(id: string): string {
  return WIDGET_META.find((widget) => widget.id === id)?.title ?? id;
}
