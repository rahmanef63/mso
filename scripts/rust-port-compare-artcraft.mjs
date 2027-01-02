#!/usr/bin/env node
// Compare the real Bun router and mso-server for the ArtCraft read group in
// disposable homes. Memory probes use synthetic PATH commands only.
import { results, compare } from "./lib/rust-port-artcraft-view.mjs";
import { setupMain, operator } from "./lib/rust-port-artcraft-fixtures.mjs";
import { mainCases } from "./lib/rust-port-artcraft-cases.mjs";
import { runStoreVariants } from "./lib/rust-port-artcraft-stores.mjs";
import { runEdgeChecks } from "./lib/rust-port-artcraft-edges.mjs";

for (const hardLimit of [true, false]) {
  await compare({
    setup: setupMain, hardLimit, cases: mainCases,
    unported: [
      ["jobs POST", "/api/v1/artcraft/jobs", "POST", operator],
      ["job DELETE", "/api/v1/artcraft/jobs/ac_1", "DELETE", operator],
    ],
  });
}
console.log("Bun and mso-server matched", results.cases, "ArtCraft cases in",
  results.variants, "variants;", results.commands, "probe commands");
await runStoreVariants();
await runEdgeChecks();
console.log("ArtCraft matched", results.cases, "responses in", results.variants,
  "disposable homes with Bun stopped; fallback and containment checks passed");
