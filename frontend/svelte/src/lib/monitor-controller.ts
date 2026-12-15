import { ApiError, readSession, type Session, type SysStats } from "./host-api.ts";
import { createSysStatsStore, type SysStatsStore, type SysStatsSubscription } from "./sys-stats-store.ts";

export type MonitorState =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "authenticated"; session: Session }
  | { kind: "ready"; session: Session; stats: SysStats }
  // Signed in, but telemetry failed. The session still unlocks the cockpit; only the
  // monitor card degrades. Before this state existed, a stats outage left the whole
  // desktop on the sign-in surface because no session was ever reported.
  | { kind: "degraded"; session: Session; message: string }
  | { kind: "error"; message: string };

export function createMonitor(
  update: (state: MonitorState) => void,
  fetcher = fetch,
  store: SysStatsStore = createSysStatsStore({ fetcher }),
) {
  let active: AbortController | undefined;
  let disposed = false;
  let session: Session | null = null;
  let subscription: SysStatsSubscription | undefined;
  let pollMs = 0;
  let lastSample: SysStats | null = null;

  function disconnect() {
    subscription?.unsubscribe();
    subscription = undefined;
  }

  function endSession() {
    session = null;
    lastSample = null;
    disconnect();
    update({ kind: "signed-out" });
  }

  function ensureSubscription() {
    if (subscription) return subscription;
    const cached = store.getSnapshot();
    subscription = store.subscribe((snap) => {
      if (!session || active || snap.loading) return;
      if (snap.errorStatus === 401) {
        // A cached failure on resume is not a new authentication challenge.
        if (snap !== cached) void refresh(true);
      } else if (snap.stats && snap.stats !== lastSample) {
        lastSample = snap.stats;
        update({ kind: "ready", session, stats: snap.stats });
      }
    }, { pollMs: pollMs || undefined });
    return subscription;
  }

  async function refresh(recheckSession = false) {
    if (disposed) return;
    if (active) { active.abort(); disconnect(); }
    const controller = active = new AbortController();
    const { signal } = controller;
    update({ kind: "loading" });
    try {
      const next = await readSession(signal, fetcher);
      if (signal.aborted) return;
      if (!next.authenticated) return endSession();
      session = next;
      update({ kind: "authenticated", session });
      if (signal.aborted) return;
      // Opening the shell can mount several telemetry consumers in the same tick.
      // Join their request, keeping a temporary subscription for manual refresh while paused.
      const sub = ensureSubscription();
      const stats = recheckSession ? null : await sub.refresh();
      if (signal.aborted) return;
      if (stats) {
        lastSample = stats;
        update({ kind: "ready", session, stats });
      } else {
        const message = store.getSnapshot().error ?? "Host metrics are unavailable. Retry, or check the backend.";
        update({ kind: "degraded", session, message });
      }
    } catch (error) {
      if (signal.aborted) return;
      // A rejected session probe must also retire the previously authenticated UI.
      // A telemetry-only denial is handled separately by the stats store.
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return endSession();
      update({ kind: "error", message: error instanceof ApiError
        ? error.message : "Could not reach the MSO API. Check the backend and retry." });
    } finally {
      if (active === controller) {
        active = undefined;
        if (!pollMs) disconnect();
      }
    }
  }

  return {
    refresh: () => refresh(),
    setPollMs(ms: number) {
      if (disposed || pollMs === ms) return;
      pollMs = ms;
      if (!ms) {
        if (!active) disconnect();
      } else if (subscription) subscription.setPollMs(ms);
      else if (session) ensureSubscription();
    },
    dispose() {
      disposed = true;
      active?.abort();
      disconnect();
    },
  };
}
