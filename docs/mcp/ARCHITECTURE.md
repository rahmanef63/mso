# MSO MCP V3 Architecture

## Layered execution flow

```text
MCP Client
  -> HTTP / Streamable Transport (app/mcp/handler.ts, lib/mcp/modern-http.ts)
  -> Public Tool Discovery & Descriptor Projection (lib/mcp/dispatch.ts, lib/mcp/tool-contract.ts, lib/mcp/v3/descriptor.ts)
  -> Tool & Compatibility Resolution (lib/mcp/dispatch-tools.ts, lib/mcp/v3/catalog.ts)
  -> Action Resolver & Validator (lib/capabilities/action-resolve.ts, lib/capabilities/action-validate.ts)
  -> Authorization, Rate Limit & Policy Kernel (lib/capabilities/execute.ts, lib/capabilities/rate-limit.ts)
  -> Domain Action Adapter (lib/mcp/v3/tools-v3-*.ts via lib/mcp/v3/legacy-delegate.ts)
  -> Canonical Host / Domain Service (lib/host/*, lib/infra/*, lib/agent/*, lib/workflow/*)
  -> Structured Response & Direct Result Serialization (lib/capabilities/response.ts, lib/mcp/dispatch-tool-support.ts)
  -> Audit & Observability (lib/host/audit-api.ts, lib/capabilities/activity.ts)
```

## Single source of truth

- `lib/capabilities/v3-types.ts` defines `CapabilityActionSpec`, `CapabilityRisk`, `V3ErrorCode`, and `V3ToolDefinition`.
- `lib/capabilities/registry.ts` provides `defineV3Tool()` and `createCapabilityRegistry()`, rejecting duplicate tool names, duplicate capability IDs, and conflicting legacy aliases at load time.
- `lib/mcp/v3/catalog.ts` registers all 20 public V3 tools in `V3_TOOLS` and indexes all 139 actions and 129 legacy aliases in `V3_REGISTRY`.
- `lib/mcp/v3/legacy-delegate.ts` delegates every consolidated action to its existing canonical MSO handler without duplicating business logic, preserving existing filesystem jails, credential denylists, optimistic concurrency hashes, revision locks, SSRF guards, and `mcpDirect` binary/image/UI results.

## Action-aware descriptor projection

- `lib/mcp/v3/descriptor.ts` filters each V3 tool's `action.enum` by caller scope (`read < write < exec`) and omits `hiddenInDefault` compatibility probes (`workflow.status`, `ui.render_surface`).
- Tool annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`, `idempotentHint`) and `securitySchemes` are computed dynamically from the actions visible to the caller's scope.
- V3 tools receive readable descriptions in both `full` and `chatgpt` profiles (eliminating the legacy 24-character truncation in `chatgpt` profile) while staying under 30 KiB total in `chatgpt` and under 40 KiB in `full`.

## Standard response envelope

Non-direct V3 actions return a compact structured envelope (`lib/capabilities/response.ts`):

```json
{
  "ok": true,
  "action": "snapshot",
  "data": {},
  "meta": { "duration_ms": 42, "truncated": false }
}
```

Direct MCP results (images from `mso_browser.capture`, file resources from `mso_terminal.export`, and MCP Apps widgets from `mso_ui.render_*` / `mso_integration.setup_open`) pass through untouched to preserve protocol-level `content` and private `_meta`.

## Architecture boundaries

- Import direction remains strictly one-way (`lib/mcp -> lib/capabilities -> lib/host`), maintaining `nonMcpMcpImports = 0` and zero structural/domain/value cycles.
- Every new TypeScript module stays under 220 lines (`node scripts/check-architecture.mjs`).
