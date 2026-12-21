import { isCapabilityDirectResult } from "@/lib/capabilities/tool";
import type { CapabilityActionSpec, CapabilityAuditSpec, CapabilityRisk, CapabilityRunContext } from "@/lib/capabilities/v3-types";
import { v3Ok } from "@/lib/capabilities/response";
import type { McpTool } from "@/lib/mcp/tool-kit";
import { TOOLS_BY_NAME } from "@/lib/mcp/tools";
import { completeToolAnnotations } from "@/lib/mcp/tool-contract";

export type LegacyActionConfig = {
  id: string;
  action: string;
  legacyName: string;
  description: string;
  risk?: CapabilityRisk;
  required?: readonly string[];
  properties?: Record<string, unknown>;
  audit?: CapabilityAuditSpec;
  /** Set false when multiple V3 actions share one legacy tool so only the primary claims the alias. */
  claimLegacyAlias?: boolean;
  examples?: readonly Record<string, unknown>[];
  hiddenInDefault?: boolean;
  /** Optional parameter normalizer translating V3 canonical args to legacy tool args. */
  mapArgs?: (args: Record<string, unknown>) => Record<string, unknown>;
  /** Optional custom runner overriding the legacy lookup when extra logic is required. */
  run?: (args: Record<string, unknown>, context: CapabilityRunContext) => Promise<unknown>;
};

export function requireLegacyTool(name: string): McpTool {
  const tool = TOOLS_BY_NAME.get(name);
  if (!tool) throw new Error(`Missing canonical legacy tool "${name}"`);
  return tool;
}

export function stripV3ControlArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    // `out["__proto__"] = v` would install a caller-supplied prototype behind the own-key checks.
    if (k === "action" || k === "__proto__" || v === undefined) continue;
    out[k] = v;
  }
  return out;
}

/**
 * A legacy audit `outcome` reads the legacy handler's raw result, but a V3 action
 * returns that result inside a success envelope. Without unwrapping, every V3
 * exec was audited as `ok:false` with `exit undefined`, and a refused command was
 * never recorded as `exec.blocked`.
 */
function unwrapLegacyAudit(audit: CapabilityAuditSpec): CapabilityAuditSpec {
  const outcome = audit.outcome;
  if (!outcome) return audit;
  return {
    ...audit,
    outcome: (result) => {
      const envelope = result as { ok?: unknown; data?: unknown } | null;
      const raw = envelope && typeof envelope === "object" && envelope.ok === true && "data" in envelope ? envelope.data : result;
      return outcome(raw);
    },
  };
}

/**
 * Wraps an existing canonical MSO tool handler as a V3 CapabilityActionSpec.
 * Preserves the exact underlying scope, audit metadata, rate limits, result
 * budgets, and direct MCP results (images, binary exports, UI resources)
 * without duplicating any business logic.
 */
export function fromLegacyTool(cfg: LegacyActionConfig): CapabilityActionSpec {
  const legacy = requireLegacyTool(cfg.legacyName);
  // Resolved hints, not only the declared ones: most destructive tools are named in the contract.
  const annotations = completeToolAnnotations(legacy);
  const risk: CapabilityRisk = cfg.risk
    ?? (annotations.destructiveHint ? "destructive" : legacy.scope);

  const canonicalArgs = cfg.mapArgs ?? stripV3ControlArgs;
  return {
    id: cfg.id,
    action: cfg.action,
    description: cfg.description,
    scope: legacy.scope,
    risk,
    ...(cfg.required ? { required: cfg.required } : {}),
    ...(cfg.properties ? { properties: cfg.properties } : {}),
    annotations,
    ...((cfg.audit ?? legacy.audit) ? { audit: cfg.audit ?? unwrapLegacyAudit(legacy.audit!) } : {}),
    ...(legacy.limit ? { limit: legacy.limit } : {}),
    ...(legacy.result ? { result: legacy.result } : {}),
    ...(cfg.claimLegacyAlias === false ? {} : { legacyAliases: [cfg.legacyName] }),
    canonicalTool: cfg.legacyName,
    canonicalArgs,
    ...(cfg.examples ? { examples: cfg.examples } : {}),
    ...(cfg.hiddenInDefault ? { hiddenInDefault: true } : {}),
    async run(args, context) {
      const startedAt = Date.now();
      const raw = cfg.run
        ? await cfg.run(args, context)
        : await legacy.run(canonicalArgs(args), context);
      if (isCapabilityDirectResult(raw)) return raw;
      const truncated = Boolean(raw && typeof raw === "object" && (raw as Record<string, unknown>).truncated === true);
      return v3Ok(cfg.action, raw, { duration_ms: Date.now() - startedAt, truncated });
    },
  };
}

/** Pick first non-empty string value across V3 canonical and legacy alias keys. */
export function pickStr(args: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = args[key];
    if (typeof val === "string" && val.length > 0) return val;
  }
  return undefined;
}
