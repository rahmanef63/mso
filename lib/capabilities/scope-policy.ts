import { SCOPES, scopeRank, type Scope } from "./scope";

/**
 * Deployment ceiling shared by transports and unattended workflow execution.
 *
 * Fail closed: an install that never set OS_MCP_MAX_SCOPE, or set a value that is
 * not a known scope, gets `read`. `write` and `exec` must be written explicitly
 * in the service environment. The Rust host keeps the same rule in
 * rust-shell/crates/mso-shell-core/src/mcp_policy.rs; change both together.
 */
export function configuredCapabilityCeiling(): Scope {
  const scope = process.env.OS_MCP_MAX_SCOPE?.trim().toLowerCase() ?? "";
  return (SCOPES as readonly string[]).includes(scope) ? scope as Scope : "read";
}

export function clampScope(asked: Scope): Scope {
  const ceiling = configuredCapabilityCeiling();
  return scopeRank(asked) > scopeRank(ceiling) ? ceiling : asked;
}
