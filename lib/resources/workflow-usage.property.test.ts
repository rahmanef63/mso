import assert from "node:assert/strict";
import * as fc from "fast-check";
import { it } from "vitest";
import { sanitizeStoredStep } from "@/lib/workflow/sanitize";
import { projectMcpRequestSent, requestUsage, workflowUsage } from "./workflow-usage";

const opts = { seed: 52404, numRuns: 100 };
const step = { tool: "project_mcp_tools", ts: new Date(0).toISOString(), id: "i", state: "completed" as const };

it("attributes concurrent upstream requests once even on thrown calls", async () => {
  await fc.assert(fc.property(fc.array(fc.nat(8), { maxLength: 40 }), async counts => {
    projectMcpRequestSent();
    const steps = await Promise.all(counts.map(async (n, i) => {
      const usage = { projectMcpHttpRequests: 0 };
      try {
        await requestUsage.run(usage, async () => {
          for (let k = 0; k < n; k++) {
            await Promise.resolve();
            projectMcpRequestSent();
          }
          if (i % 2) throw new Error("fixture");
        });
      } catch (error) { assert.equal((error as Error).message, "fixture"); }
      assert.equal(usage.projectMcpHttpRequests, n);
      return sanitizeStoredStep({ ...step, ...usage, state: i % 2 ? "failed" : "completed", durationMs: n })!;
    }));
    const metrics = workflowUsage(steps, false, true);
    assert.equal(metrics.success, false);
    assert.equal(metrics.toolCalls, counts.length);
    assert.equal(metrics.projectMcpHttpRequests, counts.reduce((a, b) => a + b, 0));
    assert.equal(metrics.unsuccessfulCalls, Math.floor(counts.length / 2));
    const sorted = [...counts].sort((a, b) => a - b);
    assert.equal(metrics.latencyMs.p50, sorted[Math.ceil(counts.length / 2) - 1] ?? null);
    assert.equal(metrics.latencyMs.p95, sorted[Math.ceil(counts.length * 0.95) - 1] ?? null);
  }), opts);
});

it("drops invalid counts and preserves compatibility with old workflow steps", async () => {
  await fc.assert(fc.property(fc.oneof(fc.string(), fc.integer({ max: -1 }), fc.constantFrom(Infinity, NaN, 0.5, null, undefined)), n => {
    const sanitized = sanitizeStoredStep({ ...step, projectMcpHttpRequests: n });
    assert.ok(sanitized && !("projectMcpHttpRequests" in sanitized));
    assert.equal(workflowUsage([sanitized], true, true).projectMcpHttpRequests, 0);
  }), opts);
});
