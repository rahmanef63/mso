#!/usr/bin/env node
// Compare the real Bun router and mso-server on the A2A agent card in disposable homes.
// No live ~/.mso, provider or remote endpoint is read.
import { results } from "./lib/rust-port-agent-card-harness.mjs";
import { runConfigs } from "./lib/rust-port-agent-card-configs.mjs";
import { runSessions } from "./lib/rust-port-agent-card-sessions.mjs";

await runConfigs();
await runSessions();
console.log("agent-card matched", results.cases, "responses in", results.variants,
  "disposable homes with Bun stopped");
