# 2026-12-15 — MSO MCP V3 Consolidation & Transport Diagnostics

## Summary

Consolidated MSO's public MCP discovery surface from **129 legacy tools** (127 in ChatGPT profile) into **20 canonical V3 domain tools** (`139` actions) backed by a single-source-of-truth capability registry, action-level authorization/validation/rate-limit/audit enforcement, a 1-call `mso_system` snapshot, deterministic progressive disclosure (`mso_help`), and diagnostic-rich MCP HTTP protocol fixes.

## Key changes

- **Action-aware capability kernel (`lib/capabilities/`)**: Added `v3-types.ts`, `response.ts`, `action-validate.ts`, `action-resolve.ts`, and `registry.ts`; updated `execute.ts` and `rate-limit.ts` to enforce per-action scope, argument validation, rate limits, audit logging, and isolated filesystem `readOnly` flags with prototype-safe action lookup.
- **20 consolidated V3 tools (`lib/mcp/v3/`)**: `mso_terminal`, `mso_system`, `mso_apps`, `mso_browser`, `mso_project`, `mso_database`, `mso_memory`, `mso_session`, `mso_agent`, `mso_a2a`, `mso_workflow`, `mso_integration`, `mso_infra`, `mso_mcp`, `mso_vault`, `mso_skill`, `mso_ui`, `mso_organization`, `mso_forge`, `mso_help`. Every one of the 129 legacy tools maps to a canonical V3 action (`0` unmapped) via zero-duplication delegation (`legacy-delegate.ts`).
- **System snapshot (`lib/host/sys-snapshot.ts`)**: Single-call read-only host/WSL/CPU/RAM/swap/disk/GPU/processes/warnings collector with argument redaction and honest `null` handling.
- **Transport fixes (`lib/mcp/modern-http.ts`, `app/mcp/handler.ts`)**: Split opaque `-32020` mismatches into field-specific diagnostic errors (`protocol_version` / `method` / `name`), fixed `initialize` modern-header handshake asymmetry, trimmed/decoded headers, aligned `Cache-Control` for cacheable modern methods, and extended token-wait re-auth to `mso_agent`.
- **Backward compatibility & rollback**: Legacy tool names remain callable by default (`MSO_MCP_ALLOW_LEGACY_CALLS=1`) and `MSO_MCP_CATALOG_MODE=legacy` restores legacy discovery immediately.
- **Documentation & benchmarks (`docs/mcp/`)**: Added README, AUDIT, ARCHITECTURE, TOOL-MAPPING, MIGRATION, SECURITY, BENCHMARK, TROUBLESHOOTING, ROLLBACK, plus machine-readable inventory, legacy mapping, 70 scenarios, and benchmark results.

## Verification

- Measured `tools/list` reduction: **129 -> 20 tools (-84.5%)**, full payload **154,743 B -> 39,157 B (-74.7%)**, ChatGPT payload **96,554 B -> 26,909 B (-72.1%)**, full description chars **35,544 -> 6,859 (-80.7%)**.
- Verified typecheck, lint, architecture ratchets, docs check, protocol regression suite, and independent QA/security suite on branch `feat/mcp-v3-consolidation`.
