export type SoftwareUpdateStatusLike = {
  current: string;
  buildSha: string;
  pendingBuild: boolean;
  running: boolean;
  log: string;
};

/**
 * The checkout SHA and the running build SHA come from different producers:
 * `current` is `git rev-parse --short` while the build metadata may hold the
 * full commit id (or an older short one). Both directions are the same commit
 * when one is a prefix of the other, and pendingBuild in self-update.ts already
 * uses exactly that rule. Short/ambiguous values are refused rather than
 * guessed; empty or non-hex values are missing evidence.
 */
export function sameCommit(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!/^[0-9a-f]{7,40}$/.test(left) || !/^[0-9a-f]{7,40}$/.test(right)) return false;
  return left.startsWith(right) || right.startsWith(left);
}

// A previous terminal marker is not evidence for the current attempt.
export function finishedSoftwareUpdate(status: SoftwareUpdateStatusLike, initialLog: string): boolean {
  // The log marker alone is not success evidence. The running build must name
  // the same commit as the checkout (full or documented abbreviated SHA); an
  // empty, different or too-short SHA means the readback is missing.
  const buildMatches = sameCommit(status.buildSha, status.current);
  const newLog = status.log.startsWith(initialLog) ? status.log.slice(initialLog.length) : status.log;
  const lastMarker = newLog.match(/(?:^|\n)[^\n]*UPDATE (OK|FAILED)[^\n]*/g)?.at(-1);
  return buildMatches && !status.running && !status.pendingBuild && lastMarker?.includes("UPDATE OK") === true;
}

/**
 * v1's nav badge required a REAL remote check (`hasAvailableUpdate` in
 * update-status-client): a `behind` count left over from a failed `git fetch`
 * must not advertise an update. A pending build is local knowledge, so it still
 * counts on its own.
 */
export function hasAvailableUpdate(
  status: { behind: number; pendingBuild: boolean; remoteChecked: boolean },
): boolean {
  return status.pendingBuild || (status.behind > 0 && status.remoteChecked);
}
