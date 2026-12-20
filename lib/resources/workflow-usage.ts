import { AsyncLocalStorage } from "node:async_hooks";
import type { WorkflowStep } from "@/lib/workflow/types";

// One counter per invocation, never a process-wide delta. A coalesced read
// belongs to the invocation that actually wrote the HTTP request.
export const requestUsage = new AsyncLocalStorage<{ projectMcpHttpRequests: number }>();

export function projectMcpRequestSent() {
  const usage = requestUsage.getStore();
  if (usage) usage.projectMcpHttpRequests++;
}

export function workflowUsage(steps: readonly WorkflowStep[], success: boolean, evidenceValid: boolean) {
  const samples = steps.flatMap(s => s.durationMs === undefined ? [] : [s.durationMs]).sort((a, b) => a - b);
  const percentile = (n: number) => samples[Math.ceil(n * samples.length) - 1] ?? null;
  return {
    success, evidenceValid, toolCalls: steps.length,
    window: "recorded-steps" as const, possiblyTruncated: steps.length >= 300,
    unsuccessfulCalls: steps.filter(s => s.state !== "completed").length,
    projectMcpHttpRequests: steps.reduce((sum, s) => sum + (s.projectMcpHttpRequests ?? 0), 0),
    latencyMs: { samples: samples.length, p50: percentile(0.5), p95: percentile(0.95) },
  };
}
