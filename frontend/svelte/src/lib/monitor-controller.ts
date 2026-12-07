import { ApiError, readSession, readStats, type Session, type SysStats } from "./host-api.ts";

export type MonitorState =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "ready"; session: Session; stats: SysStats }
  // Signed in, but telemetry failed. The session still unlocks the cockpit; only the
  // monitor card degrades. Before this state existed, a stats outage left the whole
  // desktop on the sign-in surface because no session was ever reported.
  | { kind: "degraded"; session: Session; message: string }
  | { kind: "error"; message: string };

// One owner per mounted monitor. Restart/dispose invalidates every older request,
// even when a mocked or interrupted transport ignores AbortSignal.
export function createMonitor(update: (state: MonitorState) => void, fetcher = fetch) {
  let generation = 0;
  let active: AbortController | undefined;
  let disposed = false;
  return {
    async refresh() {
      if (disposed) return;
      const run = ++generation;
      active?.abort();
      const controller = active = new AbortController();
      update({ kind: "loading" });
      try {
        const session = await readSession(controller.signal, fetcher);
        if (disposed || run !== generation) return;
        if (!session.authenticated) { update({ kind: "signed-out" }); return; }
        let stats: SysStats;
        try {
          stats = await readStats(controller.signal, fetcher);
        } catch (statsError) {
          if (disposed || run !== generation || controller.signal.aborted) return;
          update({ kind: "degraded", session, message: statsError instanceof ApiError
            ? statsError.message : "Host metrics are unavailable. Retry, or check the backend." });
          return;
        }
        if (disposed || run !== generation) return;
        update({ kind: "ready", session, stats });
      } catch (error) {
        if (disposed || run !== generation || controller.signal.aborted) return;
        update({ kind: "error", message: error instanceof ApiError
          ? error.message : "Could not reach the MSO API. Check the backend and retry." });
      }
    },
    dispose() { disposed = true; generation++; active?.abort(); },
  };
}
