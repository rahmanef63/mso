import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DOCS_CONTRACT_TESTS, buildGatePlan, classifyChanges, detectChangedFiles } from "./affected.mjs";
import { RELEASE_E2E_JOURNEYS, selectJourneys } from "../e2e/manifest.mjs";

describe("change-aware modular gate planner", () => {
  it("classifies docs-only edits and runs doc checks + doc contract tests without build/svelte/rust", () => {
    const plan = buildGatePlan(["docs/ARCHITECTURE.md", "README.md"]);
    expect(plan.mode).toBe("docs-only");
    expect(plan.steps.typecheck).toBe(false);
    expect(plan.steps.vitestTargets).toEqual([...DOCS_CONTRACT_TESTS]);
    expect(plan.steps.svelte).toBe(false);
    expect(plan.steps.rust).toBe(false);
    expect(plan.steps.buildAndE2e).toBe(false);
    expect(plan.steps.staticChecks).toEqual(["docs", "comparison", "changelog", "instance-literals"]);
  });

  it("scopes isolated lib domain changes to that domain's tests", () => {
    const plan = buildGatePlan(["lib/workflow/store.ts"]);
    expect(plan.mode).toBe("modular");
    expect(plan.steps.typecheck).toBe(true);
    expect(plan.steps.vitestTargets).toEqual(["lib/workflow"]);
    expect(plan.steps.svelte).toBe(false);
    expect(plan.steps.rust).toBe(false);
  });

  it.each([
    "frontend/svelte/src/lib/files/FilesManager.svelte",
    "rust-shell/crates/mso-shell-core/src/server.rs",
    "lib/workflow/store.ts",
  ])("keeps both documentation and code checks alongside %s", file => {
    const code = buildGatePlan([file]).steps;
    const docs = buildGatePlan(["docs/CHANGELOG.md"]).steps;
    const mixed = buildGatePlan([file, "docs/CHANGELOG.md", "docs/progress/work.md"]).steps;
    expect(mixed).toEqual({
      ...code,
      staticChecks: expect.arrayContaining([...code.staticChecks, ...docs.staticChecks]),
      vitestTargets: [...code.vitestTargets, ...DOCS_CONTRACT_TESTS],
    });
    expect(new Set(mixed.staticChecks).size).toBe(mixed.staticChecks.length);
  });

  it("keeps the deleted code path for a rename into docs, including staged and committed ranges", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mso-rename-"));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: repo });
    try {
      git("init", "-q", "-b", "feature");
      fs.writeFileSync(path.join(repo, "proxy.ts"), "export {};");
      git("add", "."); git("commit", "-qm", "base");
      git("mv", "proxy.ts", "notes.md");
      expect(detectChangedFiles({ cwd: repo, base: "HEAD" })).toEqual(["notes.md", "proxy.ts"]);
      git("commit", "-qm", "rename");
      const paths = detectChangedFiles({ cwd: repo, range: "HEAD^..HEAD" });
      expect(paths).toEqual(["notes.md", "proxy.ts"]);
      expect(buildGatePlan(paths).mode).toBe("full");
      const oddName = "notes\ncopy.md ";
      fs.writeFileSync(path.join(repo, oddName), "extra");
      const untracked = detectChangedFiles({ cwd: repo, base: "HEAD" });
      expect(untracked).toEqual([oddName]);
      expect(buildGatePlan(untracked).mode).toBe("full");
    } finally { fs.rmSync(repo, { recursive: true, force: true }); }
  });

  it("isolates rust-shell changes to rust-only workspace tests", () => {
    const plan = buildGatePlan(["rust-shell/crates/mso-shell-core/src/server.rs"]);
    expect(plan.mode).toBe("rust-only");
    expect(plan.steps.rust).toBe(true);
    expect(plan.steps.svelte).toBe(false);
    expect(plan.steps.typecheck).toBe(false);
    expect(plan.steps.vitestTargets).toEqual([]);
    expect(plan.steps.buildAndE2e).toBe(false);
  });

  it("isolates non-shell frontend/svelte changes and records Svelte module slugs", () => {
    const plan = buildGatePlan(["frontend/svelte/src/lib/workflows/WorkflowGraphCanvas.svelte"]);
    expect(plan.mode).toBe("svelte-only");
    expect(plan.classification.slices).toEqual(["workflows"]);
    expect(plan.steps.svelte).toBe(true);
    expect(plan.steps.rust).toBe(false);
    expect(plan.steps.staticChecks).toContain("features");
    expect(plan.steps.buildAndE2e).toBe(false);
  });

  it("escalates core shell Svelte edits to full mode while keeping svelte enabled", () => {
    const plan = buildGatePlan(["frontend/svelte/src/lib/shell/ShellChrome.svelte"]);
    expect(plan.mode).toBe("full");
    expect(plan.classification.core).toBe(true);
    expect(plan.classification.svelte).toBe(true);
    expect(plan.steps.svelte).toBe(true);
  });

  it("marks Svelte dependency changes so svelte:install runs", () => {
    const c = classifyChanges(["frontend/svelte/package.json"]);
    expect(c.svelte).toBe(true);
    expect(c.deps).toBe(true);
  });

  it("escalates core runtime or dependency changes to full verification", () => {
    const plan = buildGatePlan(["lib/http/router.ts"]);
    expect(plan.mode).toBe("full");
    expect(plan.steps.vitestTargets).toBe("all");
    expect(plan.steps.e2eJourneys).toEqual(RELEASE_E2E_JOURNEYS.map((j) => j.id));
    expect(plan.steps.svelte).toBe(false);
    expect(plan.steps.rust).toBe(false);

    const depPlan = buildGatePlan(["package.json"]);
    expect(depPlan.mode).toBe("full");
    expect(depPlan.steps.svelte).toBe(true);
    expect(depPlan.steps.rust).toBe(true);
  });

  it("falls back to shell-status smoke when an isolated slice has no dedicated E2E journey", () => {
    expect(selectJourneys({ core: false, slices: ["bot-desktops"] })).toEqual(["shell-status"]);
  });

  it("handles empty file lists conservatively by defaulting to full", () => {
    const c = classifyChanges([]);
    expect(c.docsOnly).toBe(false);
    expect(buildGatePlan([]).mode).toBe("full");
  });

  it("plans the full gate when the base cannot be compared, even with a dirty docs file", () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mso-affected-"));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd: repo });
    try {
      git("init", "-q", "-b", "feature");
      fs.writeFileSync(path.join(repo, "proxy.ts"), "1");
      git("add", "."); git("commit", "-qm", "work");
      fs.writeFileSync(path.join(repo, "README.md"), "dirty");
      const plan = () => buildGatePlan(detectChangedFiles({ cwd: repo })).mode;
      expect(plan()).toBe("full");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      expect(plan()).toBe("docs-only");
    } finally { fs.rmSync(repo, { recursive: true, force: true }); }
  });
});
