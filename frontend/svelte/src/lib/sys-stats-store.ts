/**
 * Shared ref-counted `/api/v1/sys/stats` store.
 *
 * Desktop widgets, menu bar telemetry, System Monitor, and Control Center share one
 * poller instead of running independent timers. Polling runs only while at least one
 * subscriber is active and the document is visible.
 */
import { ApiError, readStats, type SysStats } from "./host-api.ts";
import { detectShellBridge, type ShellBridge } from "./shell-bridge.ts";

export const DEFAULT_SYS_STATS_POLL_MS = 4_000;
export const MIN_SYS_STATS_POLL_MS = 1_000;

export type SysStatsSnapshot = {
  readonly stats: SysStats | null;
  readonly updatedAt: number | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly errorStatus: number | null;
};

export type SysStatsSubscribeOptions = { pollMs?: number; active?: boolean };

export type SysStatsSubscription = {
  setActive: (active: boolean) => void;
  setPollMs: (pollMs: number) => void;
  refresh: (force?: boolean) => Promise<SysStats | null>;
  unsubscribe: () => void;
};

export type SysStatsStoreOptions = {
  fetcher?: typeof fetch;
  bridge?: ShellBridge;
  defaultPollMs?: number;
  minPollMs?: number;
  isVisible?: () => boolean;
  now?: () => number;
  addVisibilityListener?: (onChange: () => void) => () => void;
};

type Entry = { listener: (snap: SysStatsSnapshot) => void; pollMs: number; active: boolean };

const defaultIsVisible = () =>
  typeof document === "undefined" || (!document.hidden && document.visibilityState !== "hidden");

const defaultVisibilityListener = (onChange: () => void): (() => void) => {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
};

export function createSysStatsStore(options: SysStatsStoreOptions = {}) {
  const fetcher = options.fetcher ?? fetch;
  const getBridge = () => options.bridge ?? detectShellBridge();
  const minPollMs = Math.max(250, options.minPollMs ?? MIN_SYS_STATS_POLL_MS);
  const defaultPollMs = Math.max(minPollMs, options.defaultPollMs ?? DEFAULT_SYS_STATS_POLL_MS);
  const isVisible = options.isVisible ?? defaultIsVisible;
  const now = options.now ?? (() => Date.now());
  const addVis = options.addVisibilityListener ?? defaultVisibilityListener;

  const subs = new Set<Entry>();
  let snap: SysStatsSnapshot = { stats: null, updatedAt: null, loading: false, error: null, errorStatus: null };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let scheduledMs: number | null = null;
  let removeVis: (() => void) | null = null;
  let activeCtrl: AbortController | null = null;
  let inflight: Promise<SysStats | null> | null = null;
  let generation = 0;

  const activeCount = () => {
    let count = 0;
    for (const entry of subs) if (entry.active) count += 1;
    return count;
  };

  const effectivePollMs = (): number | null => {
    let fastest = Infinity;
    for (const entry of subs) {
      if (entry.active && Number.isFinite(entry.pollMs) && entry.pollMs > 0) {
        fastest = Math.min(fastest, Math.max(minPollMs, entry.pollMs));
      }
    }
    return Number.isFinite(fastest) ? fastest : null;
  };

  const notifyAll = () => { for (const entry of [...subs]) if (entry.active) entry.listener(snap); };
  const clearTimer = () => { if (timer !== null) { clearTimeout(timer); timer = null; scheduledMs = null; } };
  const detachVis = () => { if (removeVis) { removeVis(); removeVis = null; } };

  function stopPolling() {
    clearTimer();
    generation += 1;
    activeCtrl?.abort();
    activeCtrl = null;
    inflight = null;
    if (snap.loading) snap = { ...snap, loading: false };
  }

  function scheduleNext() {
    clearTimer();
    const interval = effectivePollMs();
    if (interval === null || !isVisible()) return;
    scheduledMs = interval;
    timer = setTimeout(() => {
      timer = null;
      scheduledMs = null;
      if (effectivePollMs() !== null && isVisible()) void pollOnce(false);
    }, interval);
  }

  function onVisibilityChange() {
    if (effectivePollMs() === null) { stopPolling(); detachVis(); return; }
    if (!isVisible()) stopPolling();
    else void pollOnce(false);
  }

  function ensureVisListener() {
    const hasActive = activeCount() > 0;
    if (!removeVis && hasActive) removeVis = addVis(onVisibilityChange);
    else if (removeVis && !hasActive) detachVis();
  }

  async function pollOnce(force: boolean): Promise<SysStats | null> {
    if (!force && (activeCount() === 0 || !isVisible())) return snap.stats;
    if (inflight && !force) return inflight;

    clearTimer();
    if (force) activeCtrl?.abort();
    const run = ++generation;
    const ctrl = (activeCtrl = new AbortController());
    if (!snap.stats) { snap = { ...snap, loading: true }; notifyAll(); }

    let work!: Promise<SysStats | null>;
    work = (async (): Promise<SysStats | null> => {
      try {
        const stats = await readStats(ctrl.signal, fetcher, getBridge());
        if (run !== generation || ctrl.signal.aborted) return snap.stats;
        snap = { stats, updatedAt: now(), loading: false, error: null, errorStatus: null };
        notifyAll();
        return stats;
      } catch (err) {
        if (run !== generation || ctrl.signal.aborted) return snap.stats;
        const message = err instanceof ApiError ? err.message : "Host metrics unavailable.";
        const errorStatus = err instanceof ApiError ? err.status : null;
        snap = { ...snap, loading: false, error: message, errorStatus };
        notifyAll();
        return null;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
        if (inflight === work) inflight = null;
        if (run === generation && effectivePollMs() !== null && isVisible()) scheduleNext();
      }
    })();

    inflight = work;
    return work;
  }

  function syncLifecycle(newlyActivated?: Entry) {
    ensureVisListener();
    const interval = effectivePollMs();
    if (interval === null || !isVisible()) { stopPolling(); return; }
    if (newlyActivated && snap.stats !== null) newlyActivated.listener(snap);
    const fresh = snap.stats !== null && snap.updatedAt !== null && (now() - snap.updatedAt) < interval;
    if (!fresh && !inflight) void pollOnce(false);
    else if (!inflight && (scheduledMs === null || interval < scheduledMs)) scheduleNext();
  }

  return {
    subscribe(listener: (snapshot: SysStatsSnapshot) => void, subOpts: SysStatsSubscribeOptions = {}): SysStatsSubscription {
      const entry: Entry = { listener, pollMs: subOpts.pollMs ?? defaultPollMs, active: subOpts.active ?? true };
      subs.add(entry);
      if (entry.active) syncLifecycle(entry);
      return {
        setActive(next: boolean) {
          if (!subs.has(entry) || entry.active === next) return;
          entry.active = next;
          syncLifecycle(next ? entry : undefined);
        },
        setPollMs(nextMs: number) {
          if (!subs.has(entry) || entry.pollMs === nextMs) return;
          entry.pollMs = nextMs;
          syncLifecycle();
        },
        refresh: (force = false) => (entry.active && isVisible() ? pollOnce(force) : Promise.resolve(snap.stats)),
        unsubscribe() { if (subs.delete(entry)) syncLifecycle(); },
      };
    },
    publish(stats: SysStats) {
      snap = { stats, updatedAt: now(), loading: false, error: null, errorStatus: null };
      notifyAll();
    },
    refresh: (force = true) => pollOnce(force),
    getSnapshot: () => snap,
    getActiveCount: activeCount,
    dispose() { subs.clear(); stopPolling(); detachVis(); },
  };
}

export type SysStatsStore = ReturnType<typeof createSysStatsStore>;

export const sharedSysStatsStore = createSysStatsStore();
