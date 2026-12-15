# MSO MCP V3

MSO MCP V3 consolidates **129 legacy MCP tools** into **20 compact, domain-oriented public tools** (`139` actions) designed for reliable first-attempt operation by both frontier and smaller language models.

## Quick start

1. Ensure `OS_MCP_ENABLED=1` and authenticate via OAuth 2.1 + PKCE against `/mcp`.
2. Call `initialize` (legacy `2025-06-18`) or `server/discover` (modern `2026-07-28`), then `tools/list`.
3. Call any domain tool directly with an explicit `action`:

```json
// Complete system snapshot in one call (CPU, RAM, swap, disk, GPU, processes)
{ "name": "mso_system", "arguments": { "action": "snapshot" } }

// Read a file
{ "name": "mso_terminal", "arguments": { "action": "read", "path": "/home/user/project/README.md" } }

// Run a bounded command
{ "name": "mso_terminal", "arguments": { "action": "execute", "command": "free -h", "timeout_ms": 10000 } }

// Discover exact arguments for any task on demand
{ "name": "mso_help", "arguments": { "query": "check WSL memory usage" } }
```

## Public tool catalog (20 tools)

| # | Public tool | Responsibility | Scope range |
|---|---|---|---|
| 01 | `mso_terminal` | Filesystem CRUD, search/grep/glob, file transfer, shell exec, jobs, PTY | `read` / `write` / `exec` |
| 02 | `mso_system` | Unified `snapshot`, stats, processes, VPS status | `read` |
| 03 | `mso_apps` | Managed apps listing, logs, lifecycle power | `read` / `write` |
| 04 | `mso_browser` | Camoufox status, power, cockpit screen capture | `read` / `exec` |
| 05 | `mso_project` | Project discovery, state, diff, candidates, assets, scripts, functions | `read` / `write` / `exec` |
| 06 | `mso_database` | Project-local Convex status, tools, read-only query, tool call | `exec` |
| 07 | `mso_memory` | Agent memory, project memory, project knowledge | `read` / `write` |
| 08 | `mso_session` | Durable conversation sessions, notes, flow, todos, artifacts | `read` / `write` |
| 09 | `mso_agent` | Subagents, project agents, local session peer messaging & standby | `read` / `write` / `exec` |
| 10 | `mso_a2a` | External A2A v1 agent discovery, registry, messaging, handoff | `read` / `write` / `exec` |
| 11 | `mso_workflow` | Workflows, automation flows, read pipelines, JEV decisions | `read` / `write` / `exec` |
| 12 | `mso_integration` | Connections, integration query/manage, UI setup, bounded execution | `read` / `write` / `exec` |
| 13 | `mso_infra` | Dokploy, Cloudflare, Hostinger provider inspection & mutations | `read` / `write` |
| 14 | `mso_mcp` | Project/`@host` MCP bindings (`inspect`, `upsert`, `delete`, `tools`, `call`) | `write` / `exec` |
| 15 | `mso_vault` | Repository agent-progress vault (`read`, `sync`) | `read` / `write` |
| 16 | `mso_skill` | Trusted skill `list`, `search`, `read` | `read` |
| 17 | `mso_ui` | MCP Apps UI rendering (`render_list`, `render_block`, `render_page`, `surface_apps`, `native_probe`) | `read` |
| 18 | `mso_organization` | Organization chart inspection and management | `read` / `write` |
| 19 | `mso_forge` | Tool Forge candidates, proposal, evaluation, promotion | `read` / `write` / `exec` |
| 20 | `mso_help` | Deterministic progressive disclosure by `topic`, `tool`, `action`, or `query` | `read` |

## Action discovery (`mso_help`)

- By topic: `{"topic": "terminal"}`
- By tool + action: `{"tool": "mso_terminal", "action": "execute"}`
- By natural-language query (English or Indonesian): `{"query": "cek htop laptopku"}`

`mso_help` is deterministic, requires no external LLM, respects caller scope, and returns only compact relevant action metadata.

## Parameter conventions

Standard top-level parameter names across all V3 tools:
`action`, `target`, `path`, `query`, `command`, `project_id` (legacy `project` also accepted), `session_id`, `agent_id`, `job_id`, `timeout_ms`, `limit`, `cursor`.

## Permission model

Every action independently enforces OAuth scope (`read < write < exec`), per-action input validation, per-action rate limits, per-action audit logging, and workspace/credential boundaries. A `read` token only sees `read` actions in `action.enum` and is denied at call time for any `write`/`exec` action.

## Terminal & system snapshot usage

- **Terminal (`mso_terminal`)**: Filesystem operations always use native guarded `lib/host/fs*` handlers (never shell strings). `target` defaults to `"local"` and fails closed (`TARGET_UNAVAILABLE`) on mismatch; `privilege` defaults to `"user"` and rejects caller-supplied `"admin"` (`PERMISSION_DENIED`).
- **System snapshot (`mso_system`, `action: "snapshot"`)**: Returns host/WSL identity, CPU, RAM, swap, disk, GPU availability, redacted top CPU/memory processes, uptime, and threshold warnings in one read-only call. Unavailable metrics return `null`, never fabricated zeros.

## Further documentation

- [AUDIT.md](./AUDIT.md) — Phase 1 inventory, baseline measurements, and dispositions
- [ARCHITECTURE.md](./ARCHITECTURE.md) — V3 canonical registry, action kernel, and transport layers
- [TOOL-MAPPING.md](./TOOL-MAPPING.md) — Complete 129-to-20 legacy mapping table
- [MIGRATION.md](./MIGRATION.md) — Legacy compatibility adapters and client migration guide
- [SECURITY.md](./SECURITY.md) — Action-level least privilege and security verification
- [BENCHMARK.md](./BENCHMARK.md) — Before vs After payload, latency, and usability benchmarks
- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — `-32020` protocol header diagnostics and fixes
- [ROLLBACK.md](./ROLLBACK.md) — Instant configuration rollback and branch revert steps
