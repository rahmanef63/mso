// SERVER-ONLY. Cached, bounded, Owner-only AI provider quota aggregation.
// Read-only: credentials never leave process memory and never enter responses or logs.
import os from "node:os";
import type { AiProviderUsage, AiUsageSnapshot } from "@/lib/contracts/ai-usage";
import {
  probeClaude,
  probeCodex,
  probeGemini,
  probeOpenCode,
  probeZai,
  readBoundedJsonFile,
  type AiUsageProbeDeps,
  type BoundedFileResult,
} from "./ai-usage-readers";

export const AI_USAGE_CACHE_TTL_MS = 5 * 60_000;
export const AI_USAGE_REFRESH_COOLDOWN_MS = 15_000;

export type AiUsageOptions = {
  forceRefresh?: boolean;
  allowNetwork?: boolean;
  homeDir?: string;
  env?: Record<string, string | undefined>;
  readJson?: (filePath: string) => Promise<BoundedFileResult>;
  fetcher?: typeof fetch;
  now?: () => number;
  bypassCache?: boolean;
};

let cachedEntry: { at: number; snapshot: AiUsageSnapshot } | null = null;

export function resetAiUsageCache(): void {
  cachedEntry = null;
}

export async function getAiUsageSnapshot(options?: AiUsageOptions): Promise<AiUsageSnapshot> {
  const nowFn = options?.now ?? (() => Date.now());
  const nowMs = nowFn();
  const nowIso = new Date(nowMs).toISOString();
  const env = options?.env ?? process.env;

  if (env.OS_AI_USAGE_MONITOR === "0") {
    return {
      enabled: false,
      checkedAt: nowIso,
      cacheTtlMs: AI_USAGE_CACHE_TTL_MS,
      cached: false,
      providers: [],
    };
  }

  if (!options?.bypassCache && cachedEntry) {
    const age = nowMs - cachedEntry.at;
    const withinTtl = age >= 0 && age < AI_USAGE_CACHE_TTL_MS;
    const withinCooldown = age >= 0 && age < AI_USAGE_REFRESH_COOLDOWN_MS;
    if (withinTtl && (!options?.forceRefresh || withinCooldown)) {
      return { ...cachedEntry.snapshot, cached: true };
    }
  }

  const allowNetwork = options?.allowNetwork ?? (env.OS_AI_USAGE_LOCAL_ONLY !== "1");
  const deps: AiUsageProbeDeps = {
    homeDir: options?.homeDir ?? os.homedir(),
    env,
    allowNetwork,
    nowIso,
    readJson: options?.readJson ?? readBoundedJsonFile,
    fetcher: options?.fetcher ?? fetch,
  };

  const probes: Array<Promise<AiProviderUsage>> = [
    probeClaude(deps),
    probeCodex(deps),
    probeGemini(deps),
    probeOpenCode(deps),
    probeZai(deps),
  ];
  const fallbackLabels: ReadonlyArray<{ id: AiProviderUsage["id"]; label: string }> = [
    { id: "claude", label: "Claude Code" },
    { id: "codex", label: "Codex" },
    { id: "gemini", label: "Gemini CLI" },
    { id: "opencode", label: "OpenCode" },
    { id: "zai", label: "Z.ai GLM" },
  ];

  const settled = await Promise.allSettled(probes);
  const providers: AiProviderUsage[] = settled.map((res, idx) => {
    if (res.status === "fulfilled") return res.value;
    const meta = fallbackLabels[idx];
    return {
      id: meta.id,
      label: meta.label,
      status: "unavailable",
      plan: null,
      windows: [],
      checkedAt: nowIso,
    };
  });

  const snapshot: AiUsageSnapshot = {
    enabled: true,
    checkedAt: nowIso,
    cacheTtlMs: AI_USAGE_CACHE_TTL_MS,
    cached: false,
    providers,
  };

  if (!options?.bypassCache) {
    cachedEntry = { at: nowMs, snapshot };
  }
  return snapshot;
}
