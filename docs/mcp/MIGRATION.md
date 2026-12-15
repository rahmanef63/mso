# MSO MCP V3 Migration Guide

## Compatibility policy

MSO MCP V3 reduces default discovery noise without breaking existing clients, cached ChatGPT action snapshots, workflows, or MCP Apps widgets:

| Surface | Default (`MSO_MCP_CATALOG_MODE=v3`) | Legacy mode (`MSO_MCP_CATALOG_MODE=legacy`) |
|---|---|---|
| `tools/list` | 20 consolidated V3 tools | 129 full / 127 ChatGPT legacy tools |
| `tools/call` (V3 names) | Supported | Supported |
| `tools/call` (legacy names) | Supported via compatibility adapters (set `MSO_MCP_ALLOW_LEGACY_CALLS=0` to disable) | Supported |
| `initialize.instructions` | Concise V3 bootstrap (~522 chars) | Full legacy 7-step bootstrap |

## Migrating callers from legacy tools to V3

1. Look up the legacy tool name in [TOOL-MAPPING.md](./TOOL-MAPPING.md) or machine-readable [legacy-mapping.json](./legacy-mapping.json).
2. Replace the legacy tool name with its V3 public tool and explicit `action` field:
   - `fs_read({ path })` -> `mso_terminal({ action: "read", path })`
   - `exec_run({ command, cwd, timeoutMs })` -> `mso_terminal({ action: "execute", command, cwd, timeout_ms })`
   - `sys_stats()` + `sys_processes()` -> `mso_system({ action: "snapshot" })`
   - `projects_list()` -> `mso_project({ action: "list" })`
   - `project_database_query({ project, ... })` -> `mso_database({ action: "query", project_id, ... })`
   - `agent_session_resume({ project })` -> `mso_session({ action: "resume", project_id })`
3. Update restricted service-token `allowedTools` and `toolArgumentConstraints` before disabling legacy calls (`MSO_MCP_ALLOW_LEGACY_CALLS=0`).
4. Refresh cached external MCP client action snapshots (ChatGPT, Claude, Cursor) after deployment so clients discover the compact 20-tool catalog.

## Consumers audited

- **MCP Apps widgets** (`workflow_status`, `render_mso_surface`): remain callable at call time while hidden from default model discovery.
- **Subagent runner** (`lib/agent/subagent-runner.ts`): updated to deny `mso_agent`, `mso_session`, `mso_a2a`, and `mso_memory` alongside legacy prefixes.
- **HTTP wait re-authorization** (`app/mcp/handler.ts`): updated to recheck bearer revocation/expiry on `mso_agent` (`local.inbox`, `local.request_wait`) in addition to legacy `local_agent_inbox` and `local_agent_request_wait`.
- **Internal test suites & generators**: legacy mode compatibility tests and V3 default catalog tests both run in CI.
