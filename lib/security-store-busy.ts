import { randomUUID } from "node:crypto";

// The one error every caller sees when a security store lock cannot be taken in time.
// It carries enough to decide what to do next and nothing about the store itself:
// no path, no owner PID, no lock contents.

/** Why the lock was unavailable. `abandoned_guard` never clears by waiting. */
export type StoreBusyReason = "active_owner" | "contended" | "abandoned_guard";
/** What the caller may assume about the operation it asked for. */
export type StoreBusyOutcome = "not_started" | "no_change" | "unknown";

export const SECURITY_STORE_BUSY = "security_store_busy";
export const STORE_BUSY_RETRY_MS = 2_000;

export type StoreBusyDetail = {
  code: typeof SECURITY_STORE_BUSY;
  reason: StoreBusyReason;
  /** Which kind of work was waiting, e.g. `session_artifacts`. Never a path. */
  category: string;
  outcome: StoreBusyOutcome;
  /** True only when repeating the same call is both useful and unable to duplicate work. */
  retryable: boolean;
  retryAfterMs?: number;
  correlationId: string;
};

export class SecurityStoreBusyError extends Error {
  readonly code = SECURITY_STORE_BUSY;
  readonly reason: StoreBusyReason;
  readonly correlationId = randomUUID().slice(0, 8);
  /** Set by `storePreflight` when nothing the caller asked for had begun. */
  preflight?: string;

  constructor(reason: StoreBusyReason) {
    super("security store is busy; retry the operation");
    this.name = "SecurityStoreBusyError";
    this.reason = reason;
  }
}

/** Mark a lock wait that happens before the requested work, so a refusal can say so. */
export async function storePreflight<T>(category: string, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (error) {
    if (error instanceof SecurityStoreBusyError) error.preflight ??= category;
    throw error;
  }
}

export function storeBusyDetail(error: SecurityStoreBusyError, readOnly = false): StoreBusyDetail {
  const outcome: StoreBusyOutcome = error.preflight ? "not_started" : readOnly ? "no_change" : "unknown";
  const retryable = outcome !== "unknown" && error.reason !== "abandoned_guard";
  return {
    code: SECURITY_STORE_BUSY,
    reason: error.reason,
    category: error.preflight ?? "operation",
    outcome,
    retryable,
    ...(retryable ? { retryAfterMs: STORE_BUSY_RETRY_MS } : {}),
    correlationId: error.correlationId,
  };
}

const OUTCOME: Record<StoreBusyOutcome, string> = {
  not_started: "The requested operation did not start.",
  no_change: "The operation only reads, so nothing changed.",
  unknown: "The operation may have been partly applied.",
};

/** Plain guidance for a person or an agent. The same facts are in `StoreBusyDetail`. */
export function storeBusyMessage(detail: StoreBusyDetail): string {
  const next = detail.reason === "abandoned_guard"
    ? "Waiting will not clear it: an interrupted process left a lock guard behind. Ask the operator to follow \"security store is busy\" in docs/TROUBLESHOOTING.md."
    : detail.retryable
      ? `Wait ${STORE_BUSY_RETRY_MS / 1000} seconds and retry, at most 3 times.`
      : "Check the current state before trying again. Do not repeat it automatically.";
  return `security store is busy. ${OUTCOME[detail.outcome]} ${next} `
    + `[${detail.code} reason=${detail.reason} category=${detail.category} outcome=${detail.outcome} retryable=${detail.retryable} ref=${detail.correlationId}]`;
}

/** Server log line that a reported `ref` can be matched against. */
export function logStoreBusy(detail: StoreBusyDetail): void {
  console.warn(`[security-store] busy ref=${detail.correlationId} reason=${detail.reason} category=${detail.category} outcome=${detail.outcome}`);
}
