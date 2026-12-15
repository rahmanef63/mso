# MSO MCP V3 Security Model

Consolidating 129 tools into 20 public tools **never consolidates permissions**.

## Confirmed security controls

1. **Action-level least privilege (`lib/capabilities/execute.ts`)**:
   - Action resolution runs before scope, validation, rate limiting, audit, and execution.
   - `Object.prototype.hasOwnProperty.call` rejects prototype-shaped action names (`__proto__`, `constructor`, `toString`) with `-32602`.
   - Every action declares its own `scope` (`read`, `write`, `exec`) and `risk` (`read`, `write`, `exec`, `destructive`).
   - A `read` token calling a `write` or `exec` action on a mixed-scope tool (`mso_terminal`, `mso_project`, `mso_apps`, `mso_browser`, `mso_session`, `mso_agent`, `mso_a2a`, `mso_workflow`, `mso_infra`, `mso_integration`, `mso_vault`, `mso_organization`, `mso_forge`) is denied before handler execution and audited as `mcp.denied`.
2. **Scope-filtered discovery (`lib/mcp/v3/descriptor.ts`)**:
   - `tools/list` removes disallowed actions from `action.enum` and omits tools with zero permitted actions (for example, `mso_database` and `mso_mcp` are hidden from `read` tokens).
3. **Terminal target & privilege safety (`lib/mcp/v3/terminal-exec.ts`)**:
   - `privilege` defaults to `"user"`. Caller-supplied `privilege: "admin"` is unconditionally rejected server-side with `PERMISSION_DENIED`.
   - `target` defaults to `"local"` and rejects mismatched runtime targets (such as `"windows"` or `"vps"` from Linux/WSL) with `TARGET_UNAVAILABLE`.
   - Filesystem actions use native guarded `lib/host/fs*` handlers, preserving `OS_FS_READ_ROOTS`, `OS_FS_WRITE_ROOTS`, credential path denylists (`.env*`, `~/.ssh`, `~/.mso`), symlink realpath checks, and `withIsolatedFilesystem(..., { readOnly: action.scope === "read" })`.
4. **System snapshot redaction (`lib/host/sys-snapshot.ts`)**:
   - Read-only collection with zero software installation or system mutation.
   - Process command arguments redact `--token`, `--password`, `--api-key`, `Bearer ...`, `KEY=secret`, and URL credentials before returning output.
   - Explicitly separates WSL metrics from Windows host resources and rejects cross-target inspection requests with `TARGET_UNAVAILABLE`.
5. **Per-action rate limits & audit (`lib/capabilities/rate-limit.ts`, `execute.ts`)**:
   - Each action preserves its canonical legacy rate-limit bucket and audit metadata; read-only queries and high-risk mutations never collapse into one shared bucket.
   - Closed legacy audit gap on `mso_database` (`query` now emits `exec.run` audit metadata).
6. **Subagent & token-wait boundaries**:
   - `lib/agent/subagent-runner.ts` denies `mso_agent`, `mso_session`, `mso_a2a`, and `mso_memory` inside child subagents to prevent recursive spawning or parent-session escape.
   - `app/mcp/handler.ts` enforces live bearer re-authorization on `mso_agent` (`local.inbox`, `local.request_wait`).
   - Token `allowedTools` and `toolArgumentConstraints` apply equally to V3 tools and legacy compatibility calls.
7. **Credential & `.mcp.json` isolation**:
   - `mso_vault` is strictly a repository agent-progress vault projection (not a secrets store).
   - `mso_integration` exposes no credential parameters; setup tokens remain UI-private (`_meta`).
   - `mso_mcp` never exposes `.mcp.json` contents, env vars, headers, or credentials and never adds project MCP tools to the global catalog.

## Remaining limitations & unverified areas

- External reverse proxy / Cloudflare / Traefik header forwarding and live ChatGPT client action-rescan behavior cannot be verified inside a local isolated worktree and require live-origin verification upon operator-authorized deployment.
- Live multi-host remote target execution (`target: "windows"` / `"vps"`) is intentionally unimplemented and fails closed with `TARGET_UNAVAILABLE` until an authorized remote execution bridge is added.
