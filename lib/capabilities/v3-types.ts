import type { AuditAction } from "@/lib/contracts/audit";
import type { TenantContext } from "@/lib/tenancy/authority";
import type { AuthorizationGrant } from "./authorization-grant";
import type { CapabilityRuntime } from "./runtime";
import type { Scope } from "./scope";

export type CapabilityToolProfile = "full" | "chatgpt";

export interface CapabilityRunContext {
  signal?: AbortSignal;
  liveAuthorization?: () => Promise<void>;
  tenantContext?: TenantContext;
  actor?: string;
  principal?: string;
  authorizationGrant?: AuthorizationGrant;
  sessionId?: string;
  scope: Scope;
  workflowId?: string;
  workflowActor?: string;
  recipeActor?: string;
  allowedTools?: readonly string[];
  toolArgumentConstraints?: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;
  capabilities?: CapabilityRuntime;
  toolProfile?: CapabilityToolProfile;
}

export type V3ErrorCode =
  | "INVALID_ACTION"
  | "INVALID_ARGUMENT"
  | "MISSING_ARGUMENT"
  | "TARGET_UNAVAILABLE"
  | "NOT_FOUND"
  | "PERMISSION_DENIED"
  | "APPROVAL_REQUIRED"
  | "AUTHENTICATION_REQUIRED"
  | "TIMEOUT"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

export type CapabilityRisk = "read" | "write" | "exec" | "destructive";

export interface CapabilityAuditSpec {
  action: AuditAction;
  targetArg?: string;
  outcome?: (result: unknown) => { ok: boolean; action?: AuditAction; detail?: string };
}

export interface CapabilityLimitSpec {
  max: number;
  windowMs: number;
  keyArg?: string;
  key: string;
  actionLimits?: Readonly<Record<string, { max: number; windowMs: number }>>;
}

export interface CapabilityResultSpec {
  maxTextBytes?: number;
  overflowHint?: string;
}

export interface CapabilityActionSpec {
  /** Stable unique ID, e.g. "terminal.read". */
  id: string;
  /** Action verb exposed under tool.actions, e.g. "read". */
  action: string;
  description: string;
  scope: Scope;
  risk: CapabilityRisk;
  required?: readonly string[];
  properties?: Record<string, unknown>;
  /** Optional strict allowlist of parameter keys. */
  allowedKeys?: readonly string[];
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean; idempotentHint?: boolean };
  audit?: CapabilityAuditSpec;
  limit?: CapabilityLimitSpec;
  result?: CapabilityResultSpec;
  legacyAliases?: readonly string[];
  /** Single-purpose capability this action delegates to. Lifecycle policy, workflow learning,
   * session events, rate-limit buckets and audit targets key off it, never off the domain tool. */
  canonicalTool?: string;
  /** Arguments as the canonical tool names them (aliases resolved). May throw on invalid input. */
  canonicalArgs?: (args: Record<string, unknown>) => Record<string, unknown>;
  examples?: readonly Record<string, unknown>[];
  deprecated?: boolean;
  hiddenInDefault?: boolean;
  run: (args: Record<string, unknown>, context: CapabilityRunContext) => Promise<unknown>;
}

export interface V3ToolDefinition {
  name: string;
  title: string;
  description: string;
  category: string;
  defaultAction?: string;
  properties: Record<string, unknown>;
  actions: readonly CapabilityActionSpec[];
  meta?: Record<string, unknown>;
  result?: CapabilityResultSpec;
}
