#!/usr/bin/env node
// Automated feature governance validator for MSO Svelte 5 UI modules.
// Enforces feature.boundaries.json ratchets and frontend/svelte/src/lib/feature-contracts.ts coverage.
//
// The V1 ratchets were earned against `frontend/slices/<slug>/index.ts` barrels. Svelte 5 modules
// have no barrel per module: the composition root (`shell/`) imports a module's app component
// directly. The three structural metrics below keep their names but measure the V2 equivalent,
// and the policy file records that mapping. None of them may regress.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveImport, scriptBlocks } from "./lib/import-graph.mjs";
import ts from "typescript";
import { fixedStyleDeclarations } from "./feature-style-ratchet.mjs";

export { isFixedRadius, isPixelFontSize } from "./feature-style-ratchet.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Keep the legacy HTML comment opener inside a string for strict JS parsers.
const MARKUP_COMMENT = new RegExp("<!--.*?-->", "gs");
const SKIP_DIRS = new Set(["node_modules", ".svelte-kit", "build", ".git", "coverage"]);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

export function parseContractTable(root = ROOT) {
  const contractFile = path.join(root, "frontend/svelte/src/lib/feature-contracts.ts");
  const text = readFileSync(contractFile, "utf8");
  const entries = new Map();
  const re = /^\s*(?:"([a-z0-9-]+)"|([a-z0-9-]+))\s*:\s*\{\s*surfaceKind:\s*"([^"]+)"/gm;
  for (const match of text.matchAll(re)) {
    const slug = match[1] ?? match[2];
    entries.set(slug, { surfaceKind: match[3] });
  }
  return entries;
}

// Use the repository's TypeScript scanner so quoted examples and comments are
// inert. Read Svelte scripts separately from lazy imports in template expressions.
function specifiersOf(file) {
  const source = readFileSync(file, "utf8");
  const specs = new Set();
  const collect = (code) => {
    for (const ref of ts.preProcessFile(code, true, true).importedFiles) specs.add(ref.fileName);
  };
  if (file.endsWith(".svelte")) {
    const component = source.replace(MARKUP_COMMENT, "");
    collect(scriptBlocks(component));
    const markup = component.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
    if (markup.includes("import")) collect(markup);
  } else {
    collect(source);
  }
  return specs;
}

export function auditFeatures(root = ROOT) {
  const slicesDir = path.join(root, "frontend/svelte/src/lib");
  const slices = readdirSync(slicesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const contracts = parseContractTable(root);

  const missingContract = slices.filter((s) => !contracts.has(s));
  const orphanContracts = [...contracts.keys()].filter((k) => !slices.includes(k));
  const rawLocalStorageSlices = [];
  let rawConfirmCalls = 0;

  for (const slice of slices) {
    const dir = path.join(slicesDir, slice);
    const files = walk(dir).filter((f) => /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f));
    let usesLocalStorage = false;
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      if (/\b(localStorage|sessionStorage)\./.test(content)) usesLocalStorage = true;
      const confirms = content.match(/\bwindow\.(confirm|alert|prompt)\s*\(/g);
      if (confirms) rawConfirmCalls += confirms.length;
    }
    if (usesLocalStorage) rawLocalStorageSlices.push(slice);
  }

  // Cross-module edges. The shell is the composition root, so its imports define each module's
  // public surface instead of breaking it; every other module must reach a sibling module at
  // that surface (module root, or an `index` barrel) rather than into its implementation subtree.
  const sourceFiles = walk(path.join(root, "frontend/svelte/src")).filter((f) => /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f));
  const moduleOf = (file) => path.relative(slicesDir, file).split(path.sep)[0];
  const crossModule = [];
  const privateImports = [];
  for (const file of sourceFiles) {
    for (const spec of specifiersOf(file)) {
      const target = resolveImport(root, file, spec);
      if (!target) continue;
      const parts = path.relative(slicesDir, target).split(path.sep);
      if (parts[0] === ".." || !slices.includes(parts[0])) continue;
      if (parts[0] === moduleOf(file)) continue;
      const from = moduleOf(file), to = parts[0], nested = parts.length > 2;
      crossModule.push({ from, to, nested });
      // An unrelated public import or an unused index must not mask a private edge.
      if (nested && from !== "shell" && contracts.get(to)?.surfaceKind !== "support") {
        privateImports.push({ file: path.relative(root, file).split(path.sep).join("/"), spec });
      }
    }
  }

  const withoutBarrel = [];
  for (const slice of slices) {
    // `support` modules are shared helpers by declaration, so they have no public feature
    // surface to expose; a missing barrel there is not a boundary violation.
    if (contracts.get(slice)?.surfaceKind === "support") continue;
    const inbound = crossModule.filter((row) => row.to === slice && row.from !== "shell");
    if (!inbound.length) continue;
    // A sibling module must reach this one at its surface (module root or an index barrel).
    // Reaching only into its implementation subtree means there is no surface to reach.
    const hasBarrel = existsSync(path.join(slicesDir, slice, "index.ts")) || existsSync(path.join(slicesDir, slice, "index.js"));
    if (inbound.every((row) => row.nested) && !hasBarrel) withoutBarrel.push(slice);
  }

  const testRoot = path.join(root, "frontend/svelte/tests");
  const testCorpus = walk(testRoot).filter((f) => /\.(ts|mjs)$/.test(f) && !path.basename(f).startsWith("_"));
  const withoutTests = slices.filter((slice) => !testCorpus.some((file) => readFileSync(file, "utf8").includes(`src/lib/${slice}/`)));

  // `surfaceKind: "frame"` modules must be reachable from the composition root. The V1 gate
  // required `<AppFrame>`; the V2 equivalent is registration in the shell's lazy app loader or
  // shell registry, which is what makes the module an actual surface rather than dead code.
  const shellRegistered = new Set(crossModule.filter((row) => row.from === "shell").map((row) => row.to));
  const frameWithoutAppFrame = [...contracts.entries()]
    .filter(([, entry]) => entry.surfaceKind === "frame")
    .map(([slug]) => slug)
    .filter((slug) => !shellRegistered.has(slug));

  // Shell presentation tokens (`shell/feature-surface.css`) only reach a feature that reads them.
  // A fixed corner radius or a pixel font size in a feature module stays the same in every shell,
  // so these two counts may only go down. The shell module owns platform chrome and is exempt;
  // pills (999px), circles (50%) and resets (0, none, inherit) are shapes, not shell geometry.
  const fixedStyle = fixedStyleDeclarations(slicesDir, slices.filter((slice) => slice !== "shell"));

  let minifiedProductionFiles = 0;
  for (const area of ["app", "frontend/svelte/src", "lib"]) {
    for (const file of walk(path.join(root, area))) {
      if (!/\.(ts|svelte)$/.test(file) || /\.test\.ts$/.test(file)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      if (lines.some((line) => line.length > 400)) minifiedProductionFiles++;
    }
  }

  return {
    metrics: {
      slicesMissingContract: missingContract.length,
      orphanContractEntries: orphanContracts.length,
      slicesWithoutBarrel: withoutBarrel.length,
      slicesWithoutTests: withoutTests.length,
      frameSlicesWithoutAppFrame: frameWithoutAppFrame.length,
      rawConfirmCalls,
      rawLocalStorageSlices: rawLocalStorageSlices.length,
      minifiedProductionFiles,
      fixedRadiusDeclarations: fixedStyle.radius,
      pixelFontSizeDeclarations: fixedStyle.pixelFont,
    },
    details: { missingContract, orphanContracts, withoutBarrel, privateImports, withoutTests, frameWithoutAppFrame, rawLocalStorageSlices, fixedStyleBySlice: fixedStyle.bySlice },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const policy = JSON.parse(readFileSync(path.join(ROOT, "feature.boundaries.json"), "utf8"));
  const { metrics, details } = auditFeatures(ROOT);
  let failed = details.privateImports.length > 0;
  for (const { file, spec } of details.privateImports) console.error("  private module import:", file, "->", spec);
  console.log("Feature contract health");
  for (const [key, current] of Object.entries(metrics)) {
    const max = policy.ratchets[key];
    const ok = Number.isFinite(max) && current <= max;
    console.log(`  ${key.padEnd(28)} ${String(current).padStart(4)} / max ${String(max).padStart(4)} ${ok ? "PASS" : "FAIL"}`);
    if (!ok) failed = true;
  }
  if (failed) {
    if (details.missingContract.length) console.error("  missing contract:", details.missingContract.join(", "));
    if (details.orphanContracts.length) console.error("  orphan contract:", details.orphanContracts.join(", "));
    if (details.withoutBarrel.length) console.error("  no public surface for cross-module consumers:", details.withoutBarrel.join(", "));
    if (details.withoutTests.length) console.error("  no test coverage:", details.withoutTests.join(", "));
    if (details.frameWithoutAppFrame.length) console.error("  frame module not reachable from the shell:", details.frameWithoutAppFrame.join(", "));
    if (metrics.fixedRadiusDeclarations > policy.ratchets.fixedRadiusDeclarations || metrics.pixelFontSizeDeclarations > policy.ratchets.pixelFontSizeDeclarations) {
      console.error("  fixed radius / pixel font size per module (use --ui-control-radius, --feature-panel-radius, --feature-type or em):");
      for (const [slice, counts] of Object.entries(details.fixedStyleBySlice)) console.error(`    ${slice}: radius ${counts.radius}, px font ${counts.pixelFont}`);
    }
    console.error("features: contract ratchet regression — comply with docs/FRONTEND-CONTRACT.md and frontend/svelte/src/lib/feature-contracts.ts.");
    process.exit(1);
  }
  console.log("features: healthy within ratchets.");
}
