#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildImportGraph, findCycles, rel, walkSource } from "./lib/import-graph.mjs";

const ROOT = pathResolve(fileURLToPath(import.meta.url), "../..");
const policy = JSON.parse(readFileSync(pathResolve(ROOT, "architecture.boundaries.json"), "utf8"));

// Two graphs on purpose. The ratchets in architecture.boundaries.json were earned against the
// TypeScript module graph, so they are measured there and only there: mixing component file
// counts into `filesOver220`/`filesOver500`, or Svelte script cycles into `structuralCycles`,
// would change what the numbers mean without an architecture decision. The extended graph
// adds `<script>` imports from `frontend/svelte/src` so a cycle that runs through a component
// cannot hide; its VALUE cycles are gated at zero, its type cycles are reported.
const legacy = buildImportGraph(ROOT, { extensions: [".ts", ".tsx"] });
const extended = buildImportGraph(ROOT, { extensions: [".ts", ".tsx", ".mjs", ".js", ".svelte"] });
const { graph, barrel, imports } = legacy;
const cycles = findCycles(graph, barrel), structural = cycles.filter((row) => row.kind === "type");
const extendedCycles = findCycles(extended.graph, extended.barrel);
const valueCycles = extendedCycles.filter((row) => row.kind === "value");
const svelteComponents = extended.files.filter((file) => file.endsWith(".svelte")).length;
const domain = (file) => {
  const name = rel(ROOT, file);
  if (name.startsWith("frontend/svelte/src/lib/")) return name.split("/").slice(0, 5).join("/");
  if (name.startsWith("lib/")) return name.split("/").slice(0, 2).join("/");
  if (name.startsWith("frontend/slices/")) return name.split("/").slice(0, 3).join("/");
  return name.split("/")[0];
};
const crossDomain = structural.filter(({ ring }) => new Set(ring.slice(0, -1).map(domain)).size > 1);
// Component file counts stay out of the `filesOver*` ratchets; the extension list below is the
// one the ratchet has always measured.
const sourceFiles = walkSource(ROOT, ["app", "frontend", "lib", "scripts", "bin"], [".ts", ".tsx", ".mjs", ".js", ".sh"]);
const lineCount = (file) => readFileSync(file, "utf8").split("\n").filter((line) => line.trim() && !line.trim().startsWith("//")).length;
const physicalLines = (file) => readFileSync(file, "utf8").split("\n").length;
const filesOver220 = sourceFiles.filter((file) => physicalLines(file) > 220).length;
const filesOver500 = sourceFiles.filter((file) => physicalLines(file) > 500).length;
// Svelte components have their own size ratchets (the TS ones above keep their meaning), and the
// only <iframe> allowed in the app is the shared EmbeddedFrame primitive with its policy table.
const svelteSources = extended.files.filter((file) => file.endsWith(".svelte"));
const svelteOver500 = svelteSources.filter((file) => physicalLines(file) > 500).length;
const svelteOver800 = svelteSources.filter((file) => physicalLines(file) > 800).length;
const rawIframeElements = svelteSources.filter((file) => rel(ROOT, file) !== "frontend/svelte/src/lib/shell/EmbeddedFrame.svelte")
  .reduce((count, file) => count + (readFileSync(file, "utf8").replace(/<!-{2}[\s\S]*?-{2}>/g, "").match(/<iframe\b/gi)?.length ?? 0), 0);
const serverFrontendImports = imports.filter((row) => rel(ROOT, row.from).startsWith("lib/") && row.spec.startsWith("@/features/")).length;
const appshellSelfBarrelImports = imports.filter((row) => rel(ROOT, row.from).startsWith("frontend/slices/appshell/") && row.spec === "@/features/appshell").length;
const nonMcpMcpImports = imports.filter((row) => {
  const from = rel(ROOT, row.from);
  return from.startsWith("lib/") && !from.startsWith("lib/mcp/") && row.spec.startsWith("@/lib/mcp/");
}).length;
const legacyWorkflowFacadeImports = imports.filter((row) => {
  const from = rel(ROOT, row.from);
  return row.spec === "@/lib/skills/memory" && from !== "lib/skills/memory-compat.test.ts";
}).length;
const hostFacadeImports = sourceFiles.reduce((count, file) => {
  const source = readFileSync(file, "utf8");
  return count + (source.match(/from\s+["']@\/lib\/host["']/g)?.length ?? 0);
}, 0);
const legacyHostMockSeams = sourceFiles.reduce((count, file) => {
  const source = readFileSync(file, "utf8");
  return count + (source.match(/vi\.(?:doMock|mock)\(["']@\/lib\/host["']/g)?.length ?? 0);
}, 0);
const osShellAppShellProxyExports = sourceFiles.reduce((count, file) => {
  const relPath = rel(ROOT, file);
  if (!relPath.startsWith("frontend/slices/os-shell/")) return count;
  const source = readFileSync(file, "utf8");
  return count + (source.match(/export\s+\*\s+from\s+["']@\/features\/appshell["']/g)?.length ?? 0);
}, 0);
const cliEntrypointLines = readFileSync(pathResolve(ROOT, "bin/mso"), "utf8").split("\n").length;
const installerCoreLines = readFileSync(pathResolve(ROOT, "scripts/install-core.sh"), "utf8").split("\n").length;
const crossProtocol = structural.filter(({ ring }) => {
  const domains = new Set(ring.slice(0, -1).map(domain));
  return domains.has("lib/mcp") && (domains.has("lib/a2a") || domains.has("lib/agent"));
});
const metrics = { structuralCycles: structural.length, crossDomainCycles: crossDomain.length, crossProtocolCycles: crossProtocol.length, filesOver220, filesOver500, svelteOver500, svelteOver800, rawIframeElements, serverFrontendImports, appshellSelfBarrelImports, nonMcpMcpImports, legacyWorkflowFacadeImports, hostFacadeImports, legacyHostMockSeams, osShellAppShellProxyExports, cliEntrypointLines, installerCoreLines };
let failed = false;
console.log("Architecture health");
for (const [key, current] of Object.entries(metrics)) {
  const max = policy.ratchets[key];
  const ok = Number.isFinite(max) && current <= max;
  console.log(`  ${key.padEnd(26)} ${String(current).padStart(4)} / max ${String(max).padStart(4)} ${ok ? "PASS" : "FAIL"}`);
  if (!ok) failed = true;
}
console.log(`  ${"valueCycles".padEnd(26)} ${String(valueCycles.length).padStart(4)} / max    0 ${valueCycles.length === 0 ? "PASS" : "FAIL"}`);
if (valueCycles.length) failed = true;
// Informational: not a ratchet, and not counted in the legacy numbers above. Any VALUE cycle
// through a component is already gated by `valueCycles` above; this line just names the type-only
// ones, whose edges TypeScript erases.
const componentCycles = extendedCycles.filter((row) => row.ring.some((file) => file.endsWith(".svelte")));
const componentTypeCycles = componentCycles.filter((row) => row.kind === "type").length;
console.log(`  ${"svelteComponents".padEnd(26)} ${String(svelteComponents).padStart(4)} (informational, outside filesOver* ratchets)`);
console.log(`  ${"componentTypeCycles".padEnd(26)} ${String(componentTypeCycles).padStart(4)} (informational, reported not ratcheted)`);
if (process.argv.includes("--verbose")) {
  for (const row of crossDomain) console.log("\n  [cross-domain] " + row.ring.map((file) => rel(ROOT, file)).join("\n  → "));
  for (const row of componentCycles) console.log(`\n  [component/${row.kind}] ` + row.ring.map((file) => rel(ROOT, file)).join("\n  → "));
}
if (failed) {
  console.error("architecture: ratchet regression — reduce the metric or update the policy only with an explicit architecture decision.");
  process.exit(1);
}
console.log("architecture: healthy within ratchets.");
