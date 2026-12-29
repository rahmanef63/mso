#!/usr/bin/env node
// Change-aware modular gate planner. Classifies changed paths into domains and
// computes the minimum sound verification plan without silently dropping checks.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RELEASE_E2E_JOURNEYS, selectJourneys } from "../e2e/manifest.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ALL_CHECKS = ["architecture", "cycles", "features", "docs", "comparison", "changelog", "contrast", "instance-literals"];
const DOC_CHECKS = ["docs", "comparison", "changelog", "instance-literals"];
const ALL_E2E = RELEASE_E2E_JOURNEYS.map((j) => j.id);
export const DOCS_CONTRACT_TESTS = Object.freeze([
  "lib/install-docs-contract.test.ts",
  "scripts/launch-readiness-contract.test.ts",
  "scripts/readme-media.test.ts",
  "scripts/node-runtime.test.ts",
]);
const CORE_PREFIXES = [
  "app/", "frontend/svelte/src/lib/shell/", "lib/http/",
  "lib/auth/", "lib/host/", "lib/api/", "lib/contracts/", "lib/security/",
  "lib/mcp/", "lib/capabilities/", "scripts/", "bin/",
];
const CORE_FILES = new Set([
  "package.json", "bun.lock", "proxy.ts",
  "tsconfig.json", "vitest.config.mts", "eslint.config.mjs",
  "architecture.boundaries.json", "feature.boundaries.json",
]);

export function classifyChanges(changedFiles) {
  const files = [...new Set(changedFiles.filter(Boolean))].sort();
  const slices = new Set();
  const libDomains = new Set();
  let core = false, svelte = false, rust = false, deps = false, docs = false, nonDoc = false;

  for (const file of files) {
    if (file.endsWith(".md") || file.startsWith("docs/")) { docs = true; continue; }
    nonDoc = true;
    if (file === "package.json" || file === "bun.lock" || file.startsWith("patches/")) {
      deps = true; core = true; continue;
    }
    if (file === "frontend/svelte/package.json" || file === "frontend/svelte/bun.lock") {
      deps = true; svelte = true; continue;
    }
    if (file.startsWith("rust-shell/")) {
      rust = true;
      continue;
    }
    if (file.startsWith("frontend/svelte/")) {
      svelte = true;
      if (CORE_PREFIXES.some((p) => file.startsWith(p))) core = true;
      const modMatch = file.match(/^frontend\/svelte\/src\/lib\/([^/]+)\//);
      if (modMatch) slices.add(modMatch[1]);
      continue;
    }
    if (CORE_FILES.has(file) || CORE_PREFIXES.some((p) => file.startsWith(p))) core = true;
    const libMatch = file.match(/^lib\/([^/]+)\//);
    if (libMatch) { libDomains.add(libMatch[1]); continue; }
    if (!file.startsWith("public/") && !file.startsWith("templates/")) core = true;
  }

  return {
    files, core, svelte, rust, deps, docs,
    docsOnly: files.length > 0 && !nonDoc,
    slices: [...slices].sort(),
    libDomains: [...libDomains].sort(),
  };
}

export function buildGatePlan(changedFiles, { forceFull = false, repoRoot = ROOT } = {}) {
  const c = classifyChanges(changedFiles);
  if (forceFull || c.files.length === 0) {
    return {
      mode: "full",
      reason: forceFull ? "forced full mode" : "no diff detected; defaulting safely to full",
      classification: c,
      steps: {
        typecheck: true, lintTargets: ["."], staticChecks: ALL_CHECKS,
        vitestTargets: "all", svelte: true, rust: true, auditStrict: true,
        buildAndE2e: true, e2eJourneys: ALL_E2E,
      },
    };
  }
  const docTests = c.docs ? DOCS_CONTRACT_TESTS.filter((f) => existsSync(path.join(repoRoot, f))) : [];
  const sharedChecks = c.docs ? DOC_CHECKS : ["instance-literals"];
  if (c.docsOnly) {
    return {
      mode: "docs-only",
      reason: "only documentation/markdown files changed",
      classification: c,
      steps: {
        typecheck: false, lintTargets: [], staticChecks: sharedChecks,
        vitestTargets: docTests, svelte: false, rust: false, auditStrict: false,
        buildAndE2e: false, e2eJourneys: [],
      },
    };
  }
  if (c.rust && !c.core && !c.svelte && !c.deps && c.libDomains.length === 0) {
    return {
      mode: "rust-only",
      reason: c.docs ? "rust-shell workspace and documentation" : "only rust-shell workspace changed",
      classification: c,
      steps: {
        typecheck: false, lintTargets: [], staticChecks: sharedChecks,
        vitestTargets: docTests, svelte: false, rust: true, auditStrict: false,
        buildAndE2e: false, e2eJourneys: [],
      },
    };
  }
  if (c.svelte && !c.core && !c.rust && c.libDomains.length === 0) {
    const scope = c.slices.length ? `isolated Svelte module(s): ${c.slices.join(", ")}` : "isolated frontend/svelte package";
    return {
      mode: "svelte-only",
      reason: c.docs ? `${scope} and documentation` : scope,
      classification: c,
      steps: {
        typecheck: false, lintTargets: [], staticChecks: ["features", ...sharedChecks],
        vitestTargets: docTests, svelte: true, rust: false, auditStrict: false,
        buildAndE2e: false, e2eJourneys: [],
      },
    };
  }
  if (!c.core && (c.slices.length > 0 || c.libDomains.length > 0)) {
    const vitestTargets = c.libDomains
      .map((d) => `lib/${d}`)
      .filter((dir) => existsSync(path.join(repoRoot, dir)));
    const lintTargets = c.files.filter(
      (f) => /\.(ts|tsx|js|mjs|cjs)$/.test(f) && !f.startsWith("frontend/svelte/") && existsSync(path.join(repoRoot, f)),
    );
    return {
      mode: "modular",
      reason: `scoped to ${[...c.slices.map((s) => `svelte:${s}`), ...c.libDomains.map((d) => `lib:${d}`), ...(c.rust ? ["rust-shell"] : []), ...(c.docs ? ["docs"] : [])].join(", ")}`,
      classification: c,
      steps: {
        typecheck: c.libDomains.length > 0,
        lintTargets,
        staticChecks: c.docs ? ALL_CHECKS : ["architecture", "cycles", "features", "docs", "contrast", "instance-literals"],
        vitestTargets: [...vitestTargets, ...docTests],
        svelte: c.svelte, rust: c.rust, auditStrict: false, buildAndE2e: true,
        e2eJourneys: selectJourneys({ core: false, slices: c.slices, domains: c.libDomains }),
      },
    };
  }
  return {
    mode: "full",
    reason: "core shell, host API, scripts, or dependencies changed",
    classification: c,
    steps: {
      typecheck: true, lintTargets: ["."], staticChecks: ALL_CHECKS,
      vitestTargets: "all", svelte: c.svelte || c.deps, rust: c.rust || c.deps, auditStrict: true,
      buildAndE2e: true, e2eJourneys: ALL_E2E,
    },
  };
}

export function detectChangedFiles({ base = "origin/main", range = "", cwd = ROOT } = {}) {
  const diff = ["diff", "--no-renames", "--name-only", "-z"];
  const commands = range ? [[...diff, range]] : [
    [...diff, `${base}...HEAD`], diff, [...diff, "--cached"],
    ["ls-files", "--others", "--exclude-standard", "-z"],
  ];
  try {
    const files = commands.flatMap(args =>
      execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\0").filter(Boolean),
    );
    return [...new Set(files)].sort();
  } catch { return []; }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const baseIdx = args.indexOf("--base");
  const base = baseIdx >= 0 && args[baseIdx + 1] ? args[baseIdx + 1] : "origin/main";
  const rangeIdx = args.indexOf("--range");
  const range = rangeIdx >= 0 && args[rangeIdx + 1] ? args[rangeIdx + 1] : "";
  const filesIdx = args.indexOf("--files");
  const changed = filesIdx >= 0 && args[filesIdx + 1]
    ? args[filesIdx + 1].split(",").map((s) => s.trim()).filter(Boolean)
    : detectChangedFiles({ base, range });
  const plan = buildGatePlan(changed, { forceFull: args.includes("--full") });
  if (args.includes("--mode")) {
    console.log(plan.mode);
  } else if (args.includes("--json")) {
    console.log(JSON.stringify(plan, null, 2));
  } else {
    console.log(`gate-plan: mode=${plan.mode} (${plan.reason})`);
    console.log(`  changed files : ${plan.classification.files.length}`);
    console.log(`  typecheck     : ${plan.steps.typecheck}`);
    console.log(`  lint targets  : ${plan.steps.lintTargets.length ? plan.steps.lintTargets.join(", ") : "skip"}`);
    console.log(`  static checks : ${plan.steps.staticChecks.join(", ")}`);
    console.log(`  vitest        : ${Array.isArray(plan.steps.vitestTargets) ? (plan.steps.vitestTargets.join(", ") || "skip") : plan.steps.vitestTargets}`);
    console.log(`  svelte        : ${plan.steps.svelte}`);
    console.log(`  rust          : ${plan.steps.rust}`);
    console.log(`  e2e journeys  : ${plan.steps.e2eJourneys.length ? plan.steps.e2eJourneys.join(", ") : "skip"}`);
  }
}
