#!/usr/bin/env bun
// Run once per checkout with the same fixture files. Baseline requires the pre-query descriptor.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const mode = process.argv[2] ?? "candidate";
if (!["baseline", "candidate"].includes(mode)) throw new Error("Expected baseline or candidate.");
const cwd = fileURLToPath(new URL("../", import.meta.url));
const commit = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" });
const child = spawnSync("bun", [
  "run", "test", "scripts/bench-mcp-discovery.test.ts", "--reporter=verbose", "--silent=false", "--no-color", "--bail=1",
], {
  cwd, encoding: "utf8", env: { ...process.env, MSO_DISCOVERY_BENCH: mode },
});
const line = child.stdout?.split("\n").find(row => row.startsWith("MCP_DISCOVERY "));
if (child.status !== 0 || !line) {
  const reason = /Test timed out/i.test(child.stdout + child.stderr) ? " Test timed out." : "";
  console.error("No verified score." + reason + " Run MSO_DISCOVERY_BENCH=" + mode + " bun run test scripts/bench-mcp-discovery.test.ts to diagnose.");
  process.exitCode = 1;
} else {
  const report = JSON.parse(line.slice("MCP_DISCOVERY ".length));
  console.log(JSON.stringify({
    commit: commit.status === 0 ? commit.stdout.trim() : null,
    transport: "Authenticated in-process POST /mcp, ChatGPT profile, mock bindings, loopback HTTP upstream.",
    measurement: "One warmup. Totals count model tools/call and every upstream POST. Timings include client checks. Discovery handshake tools/list excluded from model calls.",
    ...report,
  }, null, 2));
}
