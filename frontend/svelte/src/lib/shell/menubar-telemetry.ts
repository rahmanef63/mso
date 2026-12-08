/**
 * Opt-in compact host telemetry controller for the desktop menu bar.
 *
 * Subscribes to the shared ref-counted `/api/v1/sys/stats` store so the menu bar,
 * desktop widgets, and System Monitor share one poller and stop polling immediately
 * when turned off or hidden.
 */

import type { SysStats } from "../host-api.ts";
import type { ShellBridge } from "../shell-bridge.ts";
import {
  createSysStatsStore,
  sharedSysStatsStore,
  type SysStatsSnapshot,
  type SysStatsStore,
  type SysStatsSubscription,
} from "../sys-stats-store.ts";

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
    store?: SysStatsStore;
  },
) {
  const pollMs = Math.max(1_000, options?.pollMs ?? MENUBAR_STATS_POLL_MS);
  const now = options?.now ?? (() => Date.now());
  const ownsStore =
    !options?.store &&
    Boolean(options?.fetcher || options?.bridge || options?.isVisible || options?.now);
  const store: SysStatsStore =
    options?.store ??
    (ownsStore
      ? createSysStatsStore({
          fetcher: options?.fetcher,
          bridge: options?.bridge,
          defaultPollMs: pollMs,
          isVisible: options?.isVisible,
          now,
        })
      : sharedSysStatsStore);

  let subscription: SysStatsSubscription | null = null;
  let disposed = false;
  let running = false;
  let hasReady = false;

  function handleSnapshot(snap: SysStatsSnapshot) {
    if (disposed || !running) return;
    if (snap.error && !snap.loading) {
      update({ kind: "error", message: snap.error });
      return;
    }
    if (snap.stats) {
      hasReady = true;
      update({ kind: "ready", stats: snap.stats, updatedAt: snap.updatedAt ?? now() });
      return;
    }
    if (snap.loading && !hasReady) {
      update({ kind: "loading" });
    }
  }

  return {
    start() {
      if (disposed || running) return;
      running = true;
      subscription = store.subscribe(handleSnapshot, { pollMs, active: true });
    },
    stop() {
      if (!running) return;
      running = false;
      hasReady = false;
      subscription?.unsubscribe();
      subscription = null;
      update({ kind: "idle" });
    },
    refresh() {
      if (!disposed && running) void subscription?.refresh(false);
    },
    dispose() {
      disposed = true;
      running = false;
      hasReady = false;
      subscription?.unsubscribe();
      subscription = null;
      if (ownsStore) store.dispose();
    },
  };
}
