import { TenantMemoryInputError } from "@/lib/tenancy/memory-tools";
import { TenantCommitUncertain } from "@/lib/tenancy/persistence-file";
import { tenantCapabilityPlan } from "@/lib/tenancy/capability";
import { capabilityReportedFailure } from "./result-outcome";
import { audit } from "@/lib/host/audit-api";
import { maybeAutoTitleAgentSession } from "@/lib/agent/session-store";
import { touchLocalAgentPresence } from "@/lib/agent/local-agent-presence";
import { activeWorkflowForActor, recordWorkflowStep, replayHandlesFromResult } from "@/lib/workflow";
import { allows, type Scope } from "./scope";
import type { CapabilityRuntime } from "./runtime";
import type { CapabilityTool } from "./tool";
import { actionProtocolErrorMessage, actionResultData, canonicalCall, canonicalToolName, invalidActionArgs, resolveCapabilityAction, validateActionArgs } from "./action-resolve";
import { activityTarget, newActivityId, recordCapabilityActivity } from "./activity";
import { recipeActor, workflowActor, type CapabilityAgentContext } from "./actors";
import { capabilityRateLimited } from "./rate-limit";
import { failureOf, flowFields, recordAgentEvent, sessionDetail, workflowFromResult } from "./execution-support";
import { withIsolatedFilesystem } from "@/lib/host/fs-api";
import { requestUsage } from "@/lib/resources/workflow-usage";
import { beginSliceCall, recordSliceUsage, serializedBytes, sliceConcurrency } from "@/lib/resources/ledger";
import { sliceForTool } from "@/lib/resources/attribution";

export interface CapabilityExecutionContext extends CapabilityAgentContext {
  capabilities?: CapabilityRuntime;
}

export type CapabilityExecutionResult =
  | { kind: "protocol_error"; code: number; message: string }
  | { kind: "error"; message: string; detail?: ReturnType<typeof failureOf>["detail"] }
  | { kind: "success"; result: unknown };

/**
 * One execution authority for every adapter. Scope, required arguments, workflow
 * correlation, rate limiting, audit/activity and session telemetry are enforced
 * here once; transports only serialize the returned outcome.
 *
 * This is also the resource measurement point (`lib/resources/ledger.ts`): every
 * call records wall time, process CPU delta, peak in-flight concurrency for its
 * owning slice, and result bytes. Attribution comes from
 * `lib/resources/attribution.ts`; a tool no slice provably owns records with
 * `slice: null` and reports as unaccounted rather than being guessed into one.
 */
export async function executeCapabilityCall(input: {
  tool: CapabilityTool;
  args: Record<string, unknown>;
  scope: Scope;
  actor?: string;
  context?: CapabilityExecutionContext;
}): Promise<CapabilityExecutionResult> {
  const slice = sliceForTool(canonicalToolName(input.tool, input.args));
  const release = beginSliceCall(slice), concurrent = sliceConcurrency(slice);
  const cpuStart = process.cpuUsage();
  const startedAt = Date.now();
  let outcome: CapabilityExecutionResult | undefined;
  try {
    outcome = await withIsolatedFilesystem(undefined, () => executeCall(input));
    return outcome;
  } finally {
    release();
    const cpu = process.cpuUsage(cpuStart);
    recordSliceUsage({
      slice,
      tool: input.tool.name,
      actor: input.actor,
      wallMs: Date.now() - startedAt,
      // Microseconds → milliseconds; user + system is the process total.
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      resultBytes: outcome?.kind === "success" ? serializedBytes(outcome.result) : 0,
      concurrent,
      at: startedAt,
    });
  }
}

async function executeCall(input: Parameters<typeof executeCapabilityCall>[0]): Promise<CapabilityExecutionResult> {
  const startedAt = Date.now();
  const { tool, args, scope, actor, context } = input;
  const name = tool.name;
  if (context?.allowedTools && !context.allowedTools.includes(name)) return { kind: "error", message: "tool is not allowed for this token" };
  const constraints = context?.toolArgumentConstraints?.[name];
  if (constraints && Object.entries(constraints).some(([key, allowed]) => typeof args[key] !== "string" || !allowed.includes(args[key] as string))) return { kind: "error", message: "tool input is not allowed for this token" };
  const resolved = resolveCapabilityAction(tool, args);
  if (!resolved.ok) return invalidActionArgs({ tool, args, scope, actor, message: resolved.message });
  try {
    const tenantPlan = await tenantCapabilityPlan(context?.tenantContext, name);
    if (tenantPlan) {
      if (!allows(scope, resolved.scope)) return { kind: "error", message: "error: insufficient tenant tool scope" };
      if (resolved.actionName === undefined ? capabilityRateLimited(tool, args, tenantPlan.principal) : capabilityRateLimited(tool, args, tenantPlan.principal, resolved.limit, resolved.actionName)) return { kind: "error", message: "error: tenant tool is rate limited" };
      return { kind: "success", result: await tenantPlan.run(args) };
    }
  } catch (error) {
    if (error instanceof TenantMemoryInputError) return { kind: "protocol_error", code: -32602, message: error.message };
    if (error instanceof TenantCommitUncertain) return { kind: "error", message: "error: tenant mutation outcome uncertain; do not retry automatically; operation " + error.operationId };
    return { kind: "error", message: "error: tenant capability unavailable or unauthorized" };
  }
  const presence = context?.principal?.startsWith("mcp-") && context.sessionId
    ? { principal: context.principal, sessionId: context.sessionId, instanceId: `mcp:${context.sessionId}` }
    : null;
  if (presence)
    await touchLocalAgentPresence(presence.principal, presence.sessionId, "ready", presence.instanceId).catch(() => undefined);

  const canonical = canonicalCall(tool, args, resolved.spec), step = canonical.name, workflowProbe = step === "workflow_status";
  const requestedWorkflowId = typeof args.workflow_id === "string" && args.workflow_id ? args.workflow_id : undefined;
  const flowActor = workflowActor(actor, context), learnedActor = recipeActor(actor, context);
  const lifecycle = step === "workflow_finish" || step === "workflow_cancel";
  const activeWorkflow = requestedWorkflowId ? await activeWorkflowForActor(flowActor, requestedWorkflowId) : null;
  const initialFlow = flowFields(activeWorkflow), target = activityTarget(canonical.args);
  const effectiveScope = resolved.scope, actionLabel = resolved.actionName ? `${name}.${resolved.actionName}` : name;

  if (!allows(scope, effectiveScope)) {
    void audit({ action: "mcp.denied", actor, target: actionLabel, ok: false, detail: `scope ${scope} < ${effectiveScope}` });
    const activityId = newActivityId();
    if (!workflowProbe) {
      void recordCapabilityActivity({ id: activityId, actor, tool: name, state: "denied", scope, ...initialFlow, target, detail: `scope ${scope} < ${effectiveScope}` });
      await recordWorkflowStep(flowActor, activeWorkflow?.id, { id: activityId, tool: step, state: "denied", target, args: canonical.args, ts: new Date().toISOString() });
      await recordAgentEvent(context, step, "denied", canonical.args, activeWorkflow?.id, target);
    }
    return { kind: "error", message: `error: this token holds scope "${scope}"; ${actionLabel} needs "${effectiveScope}".` };
  }
  if (resolved.spec) { const validation = validateActionArgs(resolved.spec, args); if (!validation.ok) return invalidActionArgs({ tool, args, scope, actor, message: validation.message }); }

  for (const key of tool.inputSchema.required ?? []) {
    if (args[key] != null) continue;
    const activityId = newActivityId(), detail = `${name} needs { ${(tool.inputSchema.required ?? []).join(", ")} }`;
    if (!workflowProbe) {
      void recordCapabilityActivity({ id: activityId, actor, tool: name, state: "invalid_args", scope, ...initialFlow, target, detail });
      await recordWorkflowStep(flowActor, activeWorkflow?.id, { id: activityId, tool: step, state: "invalid_args", target, args: canonical.args, ts: new Date().toISOString() });
      await recordAgentEvent(context, step, "invalid_args", canonical.args, activeWorkflow?.id, target);
    }
    return { kind: "protocol_error", code: -32602, message: detail };
  }

  if (requestedWorkflowId && !lifecycle && !workflowProbe && step !== "workflow_start" && step !== "skills_search" && !activeWorkflow) {
    const activityId = newActivityId(), message = "workflow_id was not found for this MSO session";
    void recordCapabilityActivity({ id: activityId, actor, tool: name, state: "failed", scope, target, detail: message });
    await recordAgentEvent(context, step, "failed", canonical.args, undefined, target);
    return { kind: "error", message: `error: ${message}. Use this conversation's exact workflow_id.` };
  }

  if (!resolved.spec || resolved.spec.canonicalTool ? capabilityRateLimited(tool, canonical.args, actor, resolved.limit) : capabilityRateLimited(tool, args, actor, resolved.limit, resolved.actionName)) {
    void audit({ action: "mcp.denied", actor, target: name, ok: false, detail: "rate limited" });
    const activityId = newActivityId();
    if (!workflowProbe) {
      void recordCapabilityActivity({ id: activityId, actor, tool: name, state: "rate_limited", scope, ...initialFlow, target, detail: "rate limited" });
      await recordWorkflowStep(flowActor, activeWorkflow?.id, { id: activityId, tool: step, state: "rate_limited", target, args: canonical.args, ts: new Date().toISOString() });
      await recordAgentEvent(context, step, "rate_limited", canonical.args, activeWorkflow?.id, target);
    }
    return { kind: "error", message: `error: ${name} is rate limited.` };
  }

  const trail = resolved.audit, auditTarget = trail?.targetArg != null ? String(canonical.args[trail.targetArg] ?? args[trail.targetArg] ?? "") : undefined;
  const activityId = newActivityId();
  if (!workflowProbe) void recordCapabilityActivity({ id: activityId, actor, tool: name, state: "started", scope, ...initialFlow, target });
  const usage = { projectMcpHttpRequests: 0 };
  try {
    if (presence)
      await touchLocalAgentPresence(
        presence.principal,
        presence.sessionId,
        step === "local_agent_inbox" ? "idle" : "busy",
        presence.instanceId,
      ).catch(() => undefined);
    const titleHint = sessionDetail(step, canonical.args, target);
    if (titleHint && context?.principal && context.sessionId && !["agent_session_current", "workflow_status", "agent_subagent_run"].includes(step))
      await maybeAutoTitleAgentSession(context.principal, context.sessionId, titleHint).catch(() => undefined);

    const needsIsolation = !lifecycle && activeWorkflow?.orchestration?.isolation === "isolated-worktree";
    const isolatedRoot = needsIsolation ? activeWorkflow?.orchestration?.workspacePath : undefined;
    if (needsIsolation && effectiveScope !== "read" && !isolatedRoot) throw new Error("isolated workflow has no verified workspace");
    const result = await requestUsage.run(usage, () => withIsolatedFilesystem(isolatedRoot, () => tool.run(args, {
      signal:context?.signal,
      liveAuthorization:context?.liveAuthorization,
      actor,
      principal: context?.principal,
      tenantContext: context?.tenantContext,
      sessionId: context?.sessionId,
      scope,
      workflowId: activeWorkflow?.id,
      workflowActor: flowActor,
      recipeActor: learnedActor,
      allowedTools: context?.allowedTools,
      toolArgumentConstraints: context?.toolArgumentConstraints,
      capabilities: context?.capabilities,
      authorizationGrant: context?.authorizationGrant,
      toolProfile: context?.toolProfile,
    }), { readOnly: effectiveScope === "read" }));
    const raw = actionResultData(resolved.spec, result);
    const reportedFailure = capabilityReportedFailure(raw) || trail?.outcome?.(result)?.ok === false;
    const completedState = reportedFailure ? "failed" : "completed";
    if (trail) {
      const outcome = trail.outcome?.(result);
      void audit({ action: outcome?.action ?? trail.action, actor, target: auditTarget, ok: !reportedFailure, detail: outcome?.detail, meta: { via: "mcp", scope } });
    }
    const durationMs = Date.now() - startedAt, completedWorkflow = workflowFromResult(raw) ?? activeWorkflow;
    const replay = replayHandlesFromResult(raw);
    if (!workflowProbe) {
      void recordCapabilityActivity({ id: activityId, actor, tool: name, state: completedState, scope, ...flowFields(completedWorkflow), target, durationMs });
      await recordWorkflowStep(flowActor, completedWorkflow?.id, {
        id: activityId, tool: step, state: completedState, target, args: canonical.args, durationMs, ...usage, ts: new Date().toISOString(),
        ...(replay.length ? { replay } : {}),
      });
      await recordAgentEvent(context, step, completedState, canonical.args, completedWorkflow?.id, target);
    }
    if (presence)
      await touchLocalAgentPresence(presence.principal, presence.sessionId, "idle", presence.instanceId).catch(() => undefined);
    return { kind: "success", result };
  } catch (error) {
    const { message, detail } = failureOf(error, effectiveScope === "read"), durationMs = Date.now() - startedAt;
    if (trail) void audit({ action: trail.action, actor, target: auditTarget, ok: false, detail: message.slice(0, 200), meta: { via: "mcp", scope } });
    if (!workflowProbe) {
      void recordCapabilityActivity({ id: activityId, actor, tool: name, state: "failed", scope, ...initialFlow, target, durationMs, detail: message.slice(0, 220) });
      await recordWorkflowStep(flowActor, activeWorkflow?.id, { id: activityId, tool: step, state: "failed", target, args: canonical.args, durationMs, ...usage, ts: new Date().toISOString() });
      await recordAgentEvent(context, step, "failed", canonical.args, activeWorkflow?.id, target);
    }
    if (presence)
      await touchLocalAgentPresence(presence.principal, presence.sessionId, "idle", presence.instanceId).catch(() => undefined);
    const protocolMessage = actionProtocolErrorMessage(error);
    return protocolMessage ? { kind: "protocol_error", code: -32602, message: protocolMessage } : { kind: "error", message: "error: " + message.slice(0, 500), ...(detail ? { detail } : {}) };
  }
}
