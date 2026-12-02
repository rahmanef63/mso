import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { name?: string; run?: string; "continue-on-error"?: boolean };
type Job = { name?: string; needs?: string[]; steps: Step[]; permissions?: Record<string, string>; "continue-on-error"?: boolean };
const workflow = parse(readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8")) as {
  permissions: Record<string, string>;
  jobs: Record<string, Job> & {
    verify: Job;
    "verify-unit": Job;
    "verify-static": Job;
    "verify-browser": Job;
    "dependency-watch": Job;
  };
};

describe("CI dependency audit safeguards", () => {
  it("keeps one strict audit entry point so one waiver map governs", () => {
    const steps = workflow.jobs["verify-static"].steps;
    const strict = steps.findIndex(step => step.run === "bun run audit:strict");
    expect(strict).toBeGreaterThanOrEqual(0);
    expect(steps[strict]["continue-on-error"]).toBeUndefined();
    // A raw `bun audit` here bypasses the waiver map in scripts/audit.mjs.
    expect(steps.some(step => /^bun audit\b/.test(step.run ?? ""))).toBe(false);
    expect(workflow.jobs["verify-static"]["continue-on-error"]).toBeUndefined();
    expect(workflow.jobs.verify["continue-on-error"]).toBeUndefined();
  });
  it("runs the isolated Svelte audit strictly so a registry outage cannot pass the gate", () => {
    const steps = workflow.jobs["verify-static"].steps;
    const svelte = steps.find(step => /svelte:audit/.test(step.run ?? ""));
    expect(svelte).toBeDefined();
    // Non-strict audit.mjs exits 0 on an unreachable registry. A CI gate must not.
    expect(svelte!.run).toBe("bun run svelte:check && bun run svelte:build && bun run svelte:audit:strict");
    expect(svelte!["continue-on-error"]).toBeUndefined();
  });
  it("retains scheduled strict auditing, fail-closed Verify aggregation, and read-only workflow authority", () => {
    expect(workflow.jobs["dependency-watch"].steps.some(step => step.run === "bun run audit:strict")).toBe(true);
    expect(workflow.permissions).toEqual({ contents: "read" });
    for (const id of ["verify", "verify-unit", "verify-static", "verify-browser"] as const) {
      expect(workflow.jobs[id].permissions).toBeUndefined();
    }
    expect(workflow.jobs.verify.name).toBe("Verify");
    expect(workflow.jobs.verify.needs).toEqual(["verify-unit", "verify-static", "verify-browser"]);
    expect(workflow.jobs["verify-unit"].steps.some(step => step.run === "bun run coverage")).toBe(true);
  });
  it("routes the node-gyp bootstrap audit through the recorded waiver list", () => {
    const runs = Object.values(workflow.jobs).flatMap(job => (job.steps ?? []).map(step => step.run ?? ""));
    // A raw `npm audit` here bypasses the osv-scanner.toml waivers.
    expect(runs.filter(run => /^npm audit\b/.test(run))).toEqual([]);
    expect(workflow.jobs["verify-static"].steps.some(step => step.run === "node scripts/audit-native-tool.mjs")).toBe(true);
  });
});

describe("CI OS shell matrix wiring", () => {
  it("runs the shell matrix after the browser journeys, never softened", () => {
    const steps = workflow.jobs["verify-browser"].steps;
    const journeys = steps.findIndex(step => step.run === "bun run svelte:e2e");
    const shells = steps.findIndex(step => step.run === "bun run svelte:shells");
    expect(journeys).toBeGreaterThanOrEqual(0);
    // Regression in #409/#427: the matrix ran nowhere in CI, so shell breakage landed green.
    expect(shells).toBe(journeys + 1);
    expect(steps[shells!]["continue-on-error"]).toBeUndefined();
  });
  it("keeps the root script pointing at the isolated suite", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
    expect(pkg.scripts["svelte:shells"]).toBe("cd frontend/svelte && bun run test:shells");
  });
});
