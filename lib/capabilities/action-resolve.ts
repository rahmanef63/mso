import { activityTarget, newActivityId, recordCapabilityActivity } from "./activity";
import { resolveActionSpec } from "./action-validate";
import { V3ActionError } from "./response";
import type { Scope } from "./scope";
import type { CapabilityTool } from "./tool";
import type { CapabilityActionSpec, V3ErrorCode } from "./v3-types";

export { resolveActionSpec, validateActionArgs } from "./action-validate";

export type CapabilityActionResolution =
  | {
      ok: true;
      scope: Scope;
      audit?: CapabilityTool["audit"];
      limit?: CapabilityTool["limit"];
      spec?: CapabilityActionSpec;
      actionName?: string;
    }
  | { ok: false; errorCode: V3ErrorCode; message: string };

export function resolveCapabilityAction(
  tool: CapabilityTool,
  args: Record<string, unknown>,
): CapabilityActionResolution {
  if (!tool.actions) return { ok: true, scope: tool.scope, audit: tool.audit, limit: tool.limit };
  const resolved = resolveActionSpec(tool, args);
  if (!resolved.ok) return { ok: false, errorCode: resolved.errorCode, message: resolved.message };
  return {
    ok: true,
    spec: resolved.spec,
    actionName: resolved.actionName,
    scope: resolved.spec.scope,
    audit: resolved.spec.audit ?? tool.audit,
    limit: resolved.spec.limit ?? tool.limit,
  };
}

export function canonicalToolName(tool: CapabilityTool, args: Record<string, unknown>): string {
  const resolved = resolveCapabilityAction(tool, args);
  return resolved.ok && resolved.spec?.canonicalTool ? resolved.spec.canonicalTool : tool.name;
}

/** The single-purpose identity of a call: a V3 action resolves to the tool it delegates to. */
export function canonicalCall(tool: CapabilityTool, args: Record<string, unknown>, spec?: CapabilityActionSpec) {
  if (!spec?.canonicalTool) return { name: tool.name, args };
  // Runs before validation, so a mapper may still reject the input; validation reports that itself.
  try { return { name: spec.canonicalTool, args: spec.canonicalArgs?.(args) ?? args }; }
  catch { return { name: spec.canonicalTool, args }; }
}

/** What the underlying handler returned, without the V3 success envelope. */
export function actionResultData(spec: CapabilityActionSpec | undefined, result: unknown): unknown {
  const envelope = spec && result && typeof result === "object" ? result as { ok?: unknown; action?: unknown; data?: unknown } : null;
  return envelope?.ok === true && envelope.action === spec?.action && "data" in envelope ? envelope.data : result;
}

export function invalidActionArgs(input: {
  tool: CapabilityTool;
  args: Record<string, unknown>;
  scope: Scope;
  actor?: string;
  message: string;
}): { kind: "protocol_error"; code: number; message: string } {
  void recordCapabilityActivity({
    id: newActivityId(),
    actor: input.actor,
    tool: input.tool.name,
    state: "invalid_args",
    scope: input.scope,
    target: activityTarget(input.args),
    detail: input.message,
  });
  return { kind: "protocol_error", code: -32602, message: input.message };
}

export function actionProtocolErrorMessage(error: unknown): string | undefined {
  return error instanceof V3ActionError && error.protocolError ? error.message : undefined;
}
