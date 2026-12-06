/**
 * Cross-layer DTOs for Owner-only AI provider usage / quota snapshots.
 *
 * Security invariant: no tokens, API keys, emails, organization IDs, or host
 * filesystem paths may ever appear in these structures.
 */

export const AI_USAGE_PROVIDERS = ["claude", "codex", "gemini", "opencode", "zai"] as const;
export type AiUsageProviderId = (typeof AI_USAGE_PROVIDERS)[number];

export type AiUsageProviderStatus = "ok" | "sign-in" | "unavailable" | "disabled";

export type AiUsageWindow = {
  /** Human-readable window name (e.g. "5h", "Weekly", "Pro", "Flash", "Session"). */
  label: string;
  /** Percentage of quota consumed (0..100), or null when the provider does not report a percentage. */
  usedPct: number | null;
  /** Percentage remaining (0..100), or null when unavailable. */
  remainingPct: number | null;
  /** ISO-8601 timestamp for next reset when reported by the provider. */
  resetsAt: string | null;
};

export type AiProviderUsage = {
  id: AiUsageProviderId;
  label: string;
  status: AiUsageProviderStatus;
  /** Coarse plan label (e.g. "Max", "Pro", "Coding Plan") or null. Never an account email/ID. */
  plan: string | null;
  windows: AiUsageWindow[];
  checkedAt: string;
  /** Short, user-facing non-secret diagnostic (e.g. "Local session detected"). */
  note?: string;
};

export type AiUsageSnapshot = {
  enabled: boolean;
  checkedAt: string;
  cacheTtlMs: number;
  cached: boolean;
  providers: AiProviderUsage[];
};
