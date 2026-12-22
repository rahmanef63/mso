// Bounded drain for SIGTERM. A restart used to reset every open socket at once, so a
// save or upload that was milliseconds from done came back as a network error.
// Must stay below the 2.5 s after which gateway_stop_identity sends SIGKILL.
export const SHUTDOWN_GRACE_MS = 2_000;

export function createRequestTracker() {
  const pending = new Set();
  let onIdle = () => {};
  const remove = (outgoing) => {
    if (pending.delete(outgoing) && pending.size === 0) onIdle();
  };
  return {
    add(outgoing) {
      pending.add(outgoing);
      outgoing.once("finish", () => remove(outgoing));
      outgoing.once("close", () => remove(outgoing));
    },
    /** Event streams never finish on their own, so a restart must not wait for them. */
    ignore: remove,
    size: () => pending.size,
    idle: () => new Promise((resolve) => { onIdle = resolve; if (pending.size === 0) resolve(); }),
  };
}

/** Stop accepting, let in-flight requests finish within the grace period, then close. */
export async function drainServer(server, tracker, graceMs = SHUTDOWN_GRACE_MS) {
  const closed = new Promise((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  let timer;
  await Promise.race([
    tracker.idle(),
    new Promise((resolve) => { timer = setTimeout(resolve, graceMs); }),
  ]);
  clearTimeout(timer);
  server.closeAllConnections();
  await closed;
}

/** One forgotten catch in any feature must not take down every terminal and session.
 *  Uncaught synchronous exceptions still end the process and systemd restarts it. */
export function logUnhandledRejections(target = process, log = console.error) {
  target.on("unhandledRejection", (reason) => {
    log("[mso-server] unhandled rejection:", reason instanceof Error ? (reason.stack ?? reason.message) : String(reason));
  });
}
