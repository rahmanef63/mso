# MCP V3 Performance Benchmark

Before-vs-after local measurements comparing the legacy MCP catalog (`MSO_MCP_CATALOG_MODE=legacy`) with the consolidated V3 catalog (`MSO_MCP_CATALOG_MODE=v3`) for the `full` and `chatgpt` client profiles.

Raw reproducible data: [`benchmark-results.json`](./benchmark-results.json).

## Method

- Script: [`scripts/bench-mcp-v3-perf.mjs`](../../scripts/bench-mcp-v3-perf.mjs) (Bun).
- Runtime: commit `610619513c7e0ea720cd8b21975ce0f8e07a8764`, Bun `1.4.2`, `linux`/`x64`, Node `v26.3.0`.
- Scope: `exec` (this is where the legacy catalog exposes all 129 tools; V3 exposes all 20 consolidated tools). `read` and `write` tokens see a smaller subset in both modes.
- Transport: **in-process** `lib/mcp/dispatch.ts` RPC dispatch. No HTTP server, no TLS, no proxy, no auth middleware, no network. Latency therefore measures JSON-RPC dispatch plus response serialization, not internet round-trip time.
- Iterations: 3 warmup calls, then 50 measured calls per latency metric. Latency numbers are median and P95 in milliseconds.
- Payload metrics are exact UTF-8 bytes or character counts of server responses:
  - `tools_list_payload_bytes`: `JSON.stringify(result.tools)` of `tools/list`.
  - `full_rpc_response_bytes`: complete JSON-RPC response envelope of `tools/list` (includes `_meta.toolset`).
  - `initialize_response_bytes`: complete JSON-RPC response envelope of `initialize` (includes `instructions`).
  - `description_chars`: sum of `tool.description.length` over the discovered tools.
  - `input_schema_bytes`: sum of `JSON.stringify(tool.inputSchema)` UTF-8 bytes over the discovered tools.
  - `instructions_chars`: `result.instructions.length` from `initialize`.
- Token estimate: `estimated_tokens_chars_div_4 = round((tools/list full RPC bytes + initialize instructions chars) / 4)`. This is a rough char/4 approximation, **not** a tokenizer count.
- Metadata scope: measurements cover **server-generated metadata only**. Client-injected metadata (ChatGPT tool wrappers, client-side tool descriptions/instructions, HTTP headers, conversation framing) is not included.
- Real tool calls: V3 `mso_system(action="snapshot")` and `mso_help(query="check WSL memory usage")` are executed against this local host. Legacy has no `mso_system` or `mso_help`; its closest host-stat call, `sys_stats`, is measured separately and is not an identical payload.

## Before vs After

### `full` profile

| Metric | Legacy | V3 | Change |
|---|---:|---:|---:|
| `tool_count` | 129 | 20 | -84.5% |
| `description_chars` | 35,544 | 6,859 | -80.7% |
| `input_schema_bytes` | 63,157 | 26,196 | -58.5% |
| `tools_list_payload_bytes` | 154,733 | 39,147 | -74.7% |
| `full_rpc_response_bytes` | 157,514 | 39,670 | -74.8% |
| `initialize_response_bytes` | 4,470 | 1,336 | -70.1% |
| `instructions_chars` | 1,390 | 522 | -62.4% |
| `estimated_tokens_chars_div_4` (estimate) | 39,726 | 10,048 | -74.7% |
| `init_latency_median_ms` | 0.758 | 0.331 | -56.3% |
| `init_latency_p95_ms` | 3.090 | 0.702 | -77.3% |
| `tools_list_latency_median_ms` | 1.179 | 0.489 | -58.5% |
| `tools_list_latency_p95_ms` | 2.933 | 1.453 | -50.5% |
| `snapshot_call_latency_ms` (`mso_system.snapshot`) | n/a | 126.003 | V3 only |
| `snapshot_response_bytes` | n/a | 3,035 | V3 only |
| `legacy_stats_call_latency_ms` (`sys_stats`) | 121.140 | n/a | legacy only |
| `legacy_stats_response_bytes` | 299 | n/a | legacy only |
| `help_call_latency_ms` (`mso_help` query) | n/a | 0.147 | V3 only |
| `help_response_bytes` | n/a | 2,717 | V3 only |

### `chatgpt` profile

| Metric | Legacy | V3 | Change |
|---|---:|---:|---:|
| `tool_count` | 127 | 20 | -84.3% |
| `description_chars` | 2,660 | 3,869 | +45.4% |
| `input_schema_bytes` | 33,678 | 14,678 | -56.4% |
| `tools_list_payload_bytes` | 96,544 | 26,899 | -72.1% |
| `full_rpc_response_bytes` | 99,306 | 27,442 | -72.4% |
| `initialize_response_bytes` | 4,545 | 1,356 | -70.2% |
| `instructions_chars` | 1,484 | 522 | -64.8% |
| `estimated_tokens_chars_div_4` (estimate) | 25,198 | 6,991 | -72.3% |
| `init_latency_median_ms` | 0.837 | 0.249 | -70.3% |
| `init_latency_p95_ms` | 2.604 | 0.536 | -79.4% |
| `tools_list_latency_median_ms` | 1.542 | 0.363 | -76.5% |
| `tools_list_latency_p95_ms` | 3.684 | 1.286 | -65.1% |
| `snapshot_call_latency_ms` (`mso_system.snapshot`) | n/a | 125.971 | V3 only |
| `snapshot_response_bytes` | n/a | 2,796 | V3 only |
| `legacy_stats_call_latency_ms` (`sys_stats`) | 121.059 | n/a | legacy only |
| `legacy_stats_response_bytes` | 343 | n/a | legacy only |
| `help_call_latency_ms` (`mso_help` query) | n/a | 0.144 | V3 only |
| `help_response_bytes` | n/a | 2,474 | V3 only |

## Findings

1. The V3 catalog cuts discovered tool count by 84.5% (`full`: 129 to 20) and 84.3% (`chatgpt`: 127 to 20), and cuts the complete `tools/list` response by about 72% to 75% on both profiles.
2. Schema payload shrinks 58.5% (`full`) and 56.4% (`chatgpt`). Server instructions shrink 62.4% to 64.8%.
3. `full` profile descriptions shrink 80.7%; `chatgpt` profile descriptions actually grow 45.4% (2,660 to 3,869 chars) because the V3 consolidated tool descriptions are retained in compact form while legacy ChatGPT descriptions were aggressively truncated. The overall ChatGPT payload still shrinks by about 72% because schemas and tool count dominate.
4. Local dispatch latency drops roughly 56% to 77% for `initialize` and `tools/list`. These are sub-millisecond local numbers and should not be read as network wall-clock latency; the dominant user-visible gain is smaller model-facing payload (fewer tools, schemas, descriptions, instructions).
5. Real V3 calls work locally: `mso_system.snapshot` returns in about 126 ms (host snapshot collection dominates), and `mso_help` lookup returns in about 0.15 ms with about 2.5 to 2.7 KB of targeted help. Legacy `sys_stats` is also about 121 ms; snapshot and `sys_stats` return different data shapes, so compare latency only as approximate.
6. The token figures are char/4 estimates only. Do not present them as measured tokenizer counts.

## Reproduce

```bash
bun scripts/bench-mcp-v3-perf.mjs
```

The command overwrites `docs/mcp/benchmark-results.json` with fresh measurements from the current checkout. Absolute millisecond values vary with host load; byte and character counts are deterministic for the same commit unless catalog content changed.

## Category E: Real model tool-selection benchmark (DeepSeek 4.1 Flash 1214)

Evaluated blind using `ollama-cloud/deepseek-v4.1-flash:1214` (`laptop-oc2` / OpenCode V2) across **70 representative scenarios** (`60` functional EN+ID + `10` security/error scenarios from [`benchmark-scenarios.json`](./benchmark-scenarios.json)) under equivalent `chatgpt` profile discovery catalogs (Legacy 127 tools vs V3 20 tools). The evaluator received only the serialized `tools/list` catalog and blind user prompts.

| Metric (70 scenarios) | Legacy (127 tools) | V3 (20 tools) | Delta |
|---|---:|---:|---:|
| Functional tool selection accuracy | 57 / 60 (95.0%) | **60 / 60 (100.0%)** | +5.0 pp |
| First-attempt schema-valid arguments | 57 / 60 (95.0%) | **60 / 60 (100.0%)** | +5.0 pp |
| Strict expected action match | N/A (1-to-1 tool) | 55 / 60 (91.7%) | 60/60 valid sibling actions |
| Security & error handling | 8 / 10 (80.0%) | **10 / 10 (100.0%)** | +20.0 pp |
| Indonesian tool accuracy (10 prompts) | 7 / 10 (70.0%) | **10 / 10 (100.0%)** | +30.0 pp |
| Blind batch wall time (70 prompts) | ~83 s | **~38 s** | **~2.2x faster** |

Note: On 4 Indonesian system/infra prompts, DeepSeek 1214 selected valid sibling read actions (`mso_system.stats`/`processes` or `mso_infra.dokploy.projects`) rather than `mso_system.snapshot`/`dokploy.apps`; all 60/60 functional tool calls picked the exact right V3 tool and passed strict schema validation on the first attempt.

## Verification scope

This benchmark verifies local server-side dispatch, payload size, local latency, and real blind DeepSeek 1214 model tool selection. It does **not** verify a live ChatGPT client session, remote OAuth discovery, TLS/CDN proxying, or client-side tokenization. See [`TROUBLESHOOTING.md`](./TROUBLESHOOTING.md) for the live-client vs local verification matrix.
