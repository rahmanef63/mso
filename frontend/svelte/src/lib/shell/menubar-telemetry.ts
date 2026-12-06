/**
 * Opt-in compact host telemetry controller for the desktop menu bar.
 *
 * Polls `/api/v1/sys/stats` via `readStats` only while enabled, authenticated, and
 * visible. Aborts superseded/unmounted requests and stops polling immediately when
 * turned off or backgrounded.
 */

import { ApiError, readStats, type SysStats } from "../host-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";

export type MenuBarStatsState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; stats: SysStats; updatedAt: number }
  | { kind: "error"; message: string };

export const MENUBAR_STATS_POLL_MS = 3_000;

export function formatCompactPercent(pct: number): string {
  if (!Number.isFinite(pct)) return "0%";
  return `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
}

export function formatMemoryPercent(used: number, total: number): string {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return "0%";
  return formatCompactPercent((used / total) * 100);
}

export function formatCompactBytesPerSec(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0B/s";
  if (bytesPerSec >= 1_000_000_000) return `${(bytesPerSec / 1_000_000_000).toFixed(1)}G/s`;
  if (bytesPerSec >= 1_000_000) return `${(bytesPerSec / 1_000_000).toFixed(1)}M/s`;
  if (bytesPerSec >= 1_000) return `${Math.round(bytesPerSec / 1_000)}K/s`;
  return `${Math.round(bytesPerSec)}B/s`;
}

export function formatMenuBarStatsSummary(stats: SysStats): string {
  const cpu = formatCompactPercent(stats.cpu.pct);
  const mem = formatMemoryPercent(stats.mem.used, stats.mem.total);
  const rx = stats.net?.rx ?? 0;
  const tx = stats.net?.tx ?? 0;
  const totalNet = rx + tx;
  if (totalNet > 0) {
    return `CPU ${cpu} · RAM ${mem} · NET ${formatCompactBytesPerSec(totalNet)}`;
  }
  return `CPU ${cpu} · RAM ${mem}`;
}

export function createMenuBarStatsController(
  update: (state: MenuBarStatsState) => void,
  options?: {
    fetcher?: typeof fetch;
    bridge?: ShellBridge;
    pollMs?: number;
    isVisible?: () => boolean;
    now?: () => number;
  },
) {
  const fetcher = options?.fetcher ?? fetch;
  const bridge = options?.bridge ?? detectShellBridge();
  const pollMs = Math.max(1_000, options?.pollMs ?? MENUBAR_STATS_POLL_MS);
  const isVisible = options?.isVisible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");
  const now = options?.now ?? (() => Date.now());

  let generation = 0;
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  let running = false;
  let hasReady = false;

  function clearTimer() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  async function pollOnce() {
    if (disposed || !running || !isVisible()) return;
    const run = ++generation;
    active?.abort();
    const ctrl = (active = new AbortController());
    if (!hasReady) update({ kind: "loading" });
    try {
      const stats = await readStats(ctrl.signal, fetcher, bridge);
      if (disposed || !running || run !== generation || ctrl.signal.aborted) return;
      hasReady = true;
      update({ kind: "ready", stats, updatedAt: now() });
    } catch (error) {
      if (disposed || !running || run !== generation || ctrl.signal.aborted) return;
      update({
        kind: "error",
        message: error instanceof ApiError ? error.message : "Host metrics unavailable.",
      });
    }
  }

  return {
    start() {
      if (disposed || running) return;
      running = true;
      void pollOnce();
      timer = setInterval(() => {
        void pollOnce();
      }, pollMs);
    },
    stop() {
      if (!running) return;
      running = false;
      hasReady = false;
      generation += 1;
      active?.abort();
      active = undefined;
      clearTimer();
      update({ kind: "idle" });
    },
    refresh() {
      if (!disposed && running) void pollOnce();
    },
    dispose() {
      disposed = true;
      running = false;
      hasReady = false;
      generation += 1;
      active?.abort();
      active = undefined;
      clearTimer();
    },
  };
}
