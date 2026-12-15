#!/usr/bin/env bun
// Reproducible local MCP V3 vs legacy catalog benchmark (server-side dispatch, no network).
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { dispatch } from "../lib/mcp/dispatch.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, "docs/mcp/benchmark-results.json");
const ITERATIONS = 50;
const WARMUP = 3;
const SCOPE = "exec"; // Legacy full catalog = 129 tools at exec scope; V3 = 20 tools.
const PROFILES = ["full", "chatgpt"];
const MODES = ["legacy", "v3"];

const bytes = (value) => Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value));
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const round = (n) => Math.round(n * 1000) / 1000;
  return { median_ms: round(pct(sorted, 50)), p95_ms: round(pct(sorted, 95)), min_ms: round(sorted[0]), max_ms: round(sorted[sorted.length - 1]), iterations: samples.length };
}
async function timed(fn) {
  await fn(); // warmup
  const samples = [];
  let last;
  for (let i = 0; i < ITERATIONS; i++) {
    const t0 = performance.now();
    last = await fn();
    samples.push(performance.now() - t0);
  }
  return { stats: stats(samples), last };
}
function gitCommit() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

async function measure(mode, profile) {
  process.env.MSO_MCP_CATALOG_MODE = mode;
  const context = { toolProfile: profile };
  const initReq = () => ({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mso-bench", version: "1" } } });
  const listReq = () => ({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const callReq = (name, args, id = 3) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });

  const init = await timed(async () => {
    const res = await dispatch(initReq(), SCOPE, "mso-bench", context);
    return { res, text: JSON.stringify(res) };
  });
  const list = await timed(async () => {
    const res = await dispatch(listReq(), SCOPE, "mso-bench", context);
    return { res, text: JSON.stringify(res) };
  });
  const initRes = init.last.res;
  const listRes = list.last.res;
  const tools = listRes.result.tools;
  const instructions = initRes.result.instructions ?? "";

  let snapshot = null, snapshotTool = null, legacyStats = null, help = null;
  if (mode === "v3") {
    const snap = await timed(async () => {
      const res = await dispatch(callReq("mso_system", { action: "snapshot" }), SCOPE, "mso-bench", context);
      return { res, text: JSON.stringify(res) };
    });
    snapshot = { latency: snap.stats, response_bytes: bytes(snap.last.text), ok: !snap.last.res.error && !snap.last.res.result?.isError };
    snapshotTool = "mso_system.snapshot";
    const hp = await timed(async () => {
      const res = await dispatch(callReq("mso_help", { query: "check WSL memory usage" }, 4), SCOPE, "mso-bench", context);
      return { res, text: JSON.stringify(res) };
    });
    help = { latency: hp.stats, response_bytes: bytes(hp.last.text), ok: !hp.last.res.error && !hp.last.res.result?.isError, query: "check WSL memory usage" };
  } else {
    const ls = await timed(async () => {
      const res = await dispatch(callReq("sys_stats", {}), SCOPE, "mso-bench", context);
      return { res, text: JSON.stringify(res) };
    });
    legacyStats = { latency: ls.stats, response_bytes: bytes(ls.last.text), ok: !ls.last.res.error && !ls.last.res.result?.isError, tool: "sys_stats" };
  }

  const descriptionChars = tools.reduce((sum, t) => sum + (typeof t.description === "string" ? t.description.length : 0), 0);
  const inputSchemaBytes = tools.reduce((sum, t) => sum + bytes(t.inputSchema ?? {}), 0);
  const payload = {
    mode,
    profile,
    scope: SCOPE,
    tool_count: tools.length,
    tool_names: tools.map((t) => t.name),
    description_chars: descriptionChars,
    input_schema_bytes: inputSchemaBytes,
    tools_list_payload_bytes: bytes(tools),
    full_rpc_response_bytes: bytes(list.last.text),
    initialize_response_bytes: bytes(init.last.text),
    instructions_chars: instructions.length,
    estimated_tokens_chars_div_4: Math.round((bytes(list.last.text) + instructions.length) / 4),
    init_latency_median_ms: init.stats.median_ms,
    init_latency_p95_ms: init.stats.p95_ms,
    tools_list_latency_median_ms: list.stats.median_ms,
    tools_list_latency_p95_ms: list.stats.p95_ms,
    init_latency_stats: init.stats,
    tools_list_latency_stats: list.stats,
    snapshot_call_tool: snapshotTool,
    snapshot_call_latency_ms: snapshot?.latency.median_ms ?? null,
    snapshot_call_p95_ms: snapshot?.latency.p95_ms ?? null,
    snapshot_response_bytes: snapshot?.response_bytes ?? null,
    snapshot_ok: snapshot?.ok ?? null,
    legacy_stats_call_tool: legacyStats?.tool ?? null,
    legacy_stats_call_latency_ms: legacyStats?.latency.median_ms ?? null,
    legacy_stats_call_p95_ms: legacyStats?.latency.p95_ms ?? null,
    legacy_stats_response_bytes: legacyStats?.response_bytes ?? null,
    legacy_stats_ok: legacyStats?.ok ?? null,
    help_call_latency_ms: help?.latency.median_ms ?? null,
    help_call_p95_ms: help?.latency.p95_ms ?? null,
    help_response_bytes: help?.response_bytes ?? null,
    help_ok: help?.ok ?? null,
  };
  return payload;
}

const results = {};
for (const mode of MODES) {
  for (const profile of PROFILES) {
    const key = `${mode}_${profile}`;
    results[key] = await measure(mode, profile);
    console.error(`${key}: tools=${results[key].tool_count} list_median=${results[key].tools_list_latency_median_ms}ms`);
  }
}

const report = {
  schema_version: 1,
  generated_by: "scripts/bench-mcp-v3-perf.mjs",
  runtime: {
    commit: gitCommit(),
    bun_version: Bun.version,
    platform: platform(),
    arch: arch(),
    node_version: process.version,
    cwd: ROOT.replace(process.env.HOME ?? "", "~"),
  },
  methodology: {
    transport: "in-process lib/mcp/dispatch.ts RPC dispatch; no HTTP, no network, no auth middleware",
    scope: SCOPE,
    profiles: PROFILES,
    modes: MODES,
    iterations: ITERATIONS,
    warmup_iterations: WARMUP,
    latency_includes: "dispatch() call + JSON.stringify(response) in the same Bun process",
    token_estimate_note: "estimated_tokens_chars_div_4 = round((tools/list full RPC bytes + initialize instructions chars) / 4); an approximation, NOT a tokenizer count",
    metadata_scope: "server-generated payload only; client-injected tool wrappers/instructions/headers are excluded",
    snapshot_note: "V3 mso_system action=snapshot; legacy has no mso_system/mso_help, so legacy measures sys_stats separately",
  },
  results,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
console.log(`wrote ${OUT}`);
