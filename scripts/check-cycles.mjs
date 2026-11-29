#!/usr/bin/env node
// Detect import cycles under frontend/ + lib/, including `<script>` imports inside Svelte 5
// components. Distinguishes VALUE cycles (runtime risk) from BARREL/TYPE cycles (benign —
// pure re-exports are hoisted by ESM, type-only imports erased at compile). Exits 1 only on
// VALUE cycles.
import { resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildImportGraph, findCycles, rel as toRel } from "./lib/import-graph.mjs";

const ROOT = pathResolve(fileURLToPath(import.meta.url), "../..");
const { graph, barrel } = buildImportGraph(ROOT, { dirs: ["frontend", "lib"] });
const cycles = findCycles(graph, barrel);

const value = cycles.filter((c) => c.kind === "value");
const type = cycles.filter((c) => c.kind === "type");
const rel = (f) => toRel(ROOT, f);
const components = [...graph.keys()].filter((f) => f.endsWith(".svelte")).length;
console.log(`check-cycles: ${graph.size} files scanned (${components} Svelte components) — value cycles: ${value.length}, barrel/type cycles: ${type.length}`);
for (const c of value) console.log("\n  [VALUE] " + c.ring.map(rel).join("\n  → "));
if (process.argv.includes("--verbose"))
  for (const c of type) console.log("\n  [barrel/type] " + c.ring.map(rel).join("\n  → "));
process.exit(value.length === 0 ? 0 : 1);
