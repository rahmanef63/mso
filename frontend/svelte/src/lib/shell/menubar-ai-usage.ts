/**
 * Owner-only, opt-in AI provider quota client for the desktop menu bar.
 *
 * Polls `/api/v1/sys/ai-usage` at most once every 5 minutes while enabled,
 * authenticated as Owner, and visible. Never stores quota responses in browser
 * storage and aborts in-flight calls on disable, sign-out, or unmount.
 */

import type { AiProviderUsage, AiUsageSnapshot, AiUsageWindow } from "../../../../../lib/contracts/ai-usage";
import { ApiError } from "../host-api.ts";
import { detectShellBridge, resolveApiUrl, type ShellBridge } from "../shell-bridge.ts";

export type { AiProviderUsage, AiUsageSnapshot, AiUsageWindow };

export type MenuBarAiUsageState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; snapshot: AiUsageSnapshot; refreshing: boolean }
  | { kind: "error"; message: string };

export const MENUBAR_AI_USAGE_POLL_MS = 5 * 60_000;

const VALID_STATUS = new Set(["ok", "sign-in", "unavailable", "disabled"]);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

export function validateAiUsageSnapshot(raw: unknown): AiUsageSnapshot {
  if (!isRecord(raw) || typeof raw.enabled !== "boolean" || typeof raw.checkedAt !== "string"
      || typeof raw.cacheTtlMs !== "number" || !Array.isArray(raw.providers)) {
    throw new ApiError("The AI usage response is invalid.", 502);
  }
  const providers: AiProviderUsage[] = [];
  for (const row of raw.providers) {
    if (!isRecord(row) || typeof row.id !== "string" || typeof row.label !== "string"
        || typeof row.status !== "string" || !VALID_STATUS.has(row.status)
        || typeof row.checkedAt !== "string" || !Array.isArray(row.windows)) {
      throw new ApiError("The AI usage provider entry is invalid.", 502);
    }
    const windows: AiUsageWindow[] = row.windows
      .filter((w): w is Record<string, unknown> => isRecord(w) && typeof w.label === "string")
      .map((w) => ({
        label: w.label as string,
        usedPct: typeof w.usedPct === "number" && Number.isFinite(w.usedPct) ? Math.max(0, Math.min(100, Math.round(w.usedPct))) : null,
        remainingPct: typeof w.remainingPct === "number" && Number.isFinite(w.remainingPct) ? Math.max(0, Math.min(100, Math.round(w.remainingPct))) : null,
        resetsAt: typeof w.resetsAt === "string" ? w.resetsAt : null,
      }));
    providers.push({
      id: row.id as AiProviderUsage["id"],
      label: row.label,
      status: row.status as AiProviderUsage["status"],
      plan: typeof row.plan === "string" ? row.plan : null,
      windows,
      checkedAt: row.checkedAt,
      ...(typeof row.note === "string" ? { note: row.note } : {}),
    });
  }
  return {
    enabled: raw.enabled,
    checkedAt: raw.checkedAt,
    cacheTtlMs: raw.cacheTtlMs,
    cached: Boolean(raw.cached),
    providers,
  };
}

export function summarizeAiUsagePill(snapshot: AiUsageSnapshot): { text: string; tone: "ok" | "warn" | "danger" | "muted" } {
  if (!snapshot.enabled) return { text: "AI off", tone: "muted" };
  let peakUsed: number | null = null;
  let activeCount = 0;
  for (const p of snapshot.providers) {
    if (p.status === "ok") activeCount += 1;
    for (const w of p.windows) {
      if (w.usedPct !== null && (peakUsed === null || w.usedPct > peakUsed)) {
        peakUsed = w.usedPct;
      }
    }
  }
  if (peakUsed !== null) {
    const tone = peakUsed >= 90 ? "danger" : peakUsed >= 75 ? "warn" : "ok";
    return { text: `AI ${peakUsed}%`, tone };
  }
  if (activeCount > 0) return { text: `AI ${activeCount}`, tone: "ok" };
  return { text: "AI", tone: "muted" };
}

export async function readAiUsage(
  signal: AbortSignal,
  options?: { forceRefresh?: boolean; fetcher?: typeof fetch; bridge?: ShellBridge },
): Promise<AiUsageSnapshot> {
  const fetcher = options?.fetcher ?? fetch;
  const bridge = options?.bridge ?? detectShellBridge();
  const path = options?.forceRefresh ? "/api/v1/sys/ai-usage?refresh=1" : "/api/v1/sys/ai-usage";
  const res = await fetcher(resolveApiUrl(path, bridge), {
    method: "GET",
    credentials: bridge.apiBaseOrigin ? "include" : "same-origin",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new ApiError(
      res.status === 401 || res.status === 403
        ? "Owner access is required to view AI provider quotas."
        : `AI usage request failed (${res.status}).`,
      res.status,
    );
  }
  if (!(res.headers.get("content-type")?.includes("application/json") ?? false)) {
    throw new ApiError("MSO API is unavailable for AI usage.", 502);
  }
  const body = await res.json().catch(() => null);
  return validateAiUsageSnapshot(body);
}

export function createMenuBarAiUsageController(
  update: (state: MenuBarAiUsageState) => void,
  options?: {
    fetcher?: typeof fetch;
    bridge?: ShellBridge;
    pollMs?: number;
    isVisible?: () => boolean;
  },
) {
  const fetcher = options?.fetcher ?? fetch;
  const bridge = options?.bridge ?? detectShellBridge();
  const pollMs = Math.max(30_000, options?.pollMs ?? MENUBAR_AI_USAGE_POLL_MS);
  const isVisible = options?.isVisible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");

  let generation = 0;
  let active: AbortController | undefined;
  let timer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  let running = false;
  let lastSnapshot: AiUsageSnapshot | null = null;

  function clearTimer() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  }

  async function fetchOnce(forceRefresh = false) {
    if (disposed || !running || (!forceRefresh && !isVisible())) return;
    const run = ++generation;
    active?.abort();
    const ctrl = (active = new AbortController());
    if (lastSnapshot) update({ kind: "ready", snapshot: lastSnapshot, refreshing: true });
    else update({ kind: "loading" });
    try {
      const snapshot = await readAiUsage(ctrl.signal, { forceRefresh, fetcher, bridge });
      if (disposed || !running || run !== generation || ctrl.signal.aborted) return;
      lastSnapshot = snapshot;
      update({ kind: "ready", snapshot, refreshing: false });
    } catch (error) {
      if (disposed || !running || run !== generation || ctrl.signal.aborted) return;
      update({
        kind: "error",
        message: error instanceof ApiError ? error.message : "AI provider quota unavailable.",
      });
    }
  }

  return {
    start() {
      if (disposed || running) return;
      running = true;
      void fetchOnce(false);
      timer = setInterval(() => { void fetchOnce(false); }, pollMs);
    },
    stop() {
      if (!running) return;
      running = false;
      lastSnapshot = null;
      generation += 1;
      active?.abort();
      active = undefined;
      clearTimer();
      update({ kind: "idle" });
    },
    refresh() {
      if (!disposed && running) void fetchOnce(true);
    },
    dispose() {
      disposed = true;
      running = false;
      lastSnapshot = null;
      generation += 1;
      active?.abort();
      active = undefined;
      clearTimer();
    },
  };
}
