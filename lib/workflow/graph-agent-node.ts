import { organizationTargetDigest, resolveOrganizationSeat } from "@/lib/agent/organization-runtime";
import type { CapabilityRunContext } from "@/lib/capabilities/tool";
import { completeA2AHandoff, explicitAgentContext, agentTaskResult } from "./graph-agent-handoff";
import { requireWorkflowScope, workflowExecutionContext } from "./graph-authority";
import { graphObject } from "./graph-schema";
import { receiptRedactor } from "./receipt-redaction";
import { workflowSecretValues } from "./variables";

type CallTool = (name: string, args: Record<string, unknown>) => Promise<unknown>;

export async function executeAgentNode(config: Record<string, unknown>, project: unknown, principal: string,
  context: CapabilityRunContext, call: CallTool) {
  const message = config.message ?? config.prompt;
  if (typeof message !== "string" || !message.trim()) throw new Error("agent node requires message");
  const workflow = context.workflowId ? { workflow_id: context.workflowId } : {};
  const runProject = async (target: string) => call("project_agent_run", {
    project: target, message, wait: config.wait !== false, plan_mode: Boolean(config.plan_mode),
    max_scope: ["read", "write", "exec"].includes(String(config.max_scope)) ? config.max_scope : "write", ...workflow,
  });
  if (typeof config.sessionRef === "string" && config.sessionRef.trim()) {
    const sessionRef = config.sessionRef.trim();
    const { runDurableSessionTurn } = await import("@/lib/agent/session-turn");
    const output = await runDurableSessionTurn({ principal, sessionRef, objective: message, capabilities: context.capabilities, authority: context, persist: true });
    return { output, log: `Durable agent turn completed for session ${sessionRef}.` };
  }

  if (typeof config.orgSeatId !== "string" || !config.orgSeatId) {
    if (typeof project !== "string" || !project) throw new Error("agent node requires project or organization seat");
    return { output: await runProject(project), log: "Project agent action completed." };
  }

  const seat = await resolveOrganizationSeat(config.orgSeatId);
  const target = seat.target;
  if (config.orgTargetDigest !== organizationTargetDigest(seat))
    throw new Error("organization execution binding changed; review and save the workflow before running it");
  if (seat.state !== "active" || seat.seatMode === "inactive") throw new Error(`organization seat ${seat.title} is not active`);
  const requireCompletion = config.requireCompletion === true;
  if (target.kind === "project-agent" && !requireCompletion)
    return { output: await runProject(target.project), log: `Organization seat ${seat.title} routed to project agent.` };
  if (target.kind !== "local-agent" && target.kind !== "a2a")
    throw new Error(`Organization seat ${seat.title} needs a local or A2A agent for this step.`);

  let supplied: string | undefined;
  if (requireCompletion && config.handoffContext !== undefined) {
    const redactor = receiptRedactor(await workflowSecretValues(principal));
    supplied = explicitAgentContext(redactor.value(config.handoffContext));
  }
  if (target.kind === "local-agent") {
    const objective = supplied ? message + "\n\nContext explicitly supplied by the workflow:\n" + supplied : message;
    const result = await call("local_agent_request", { target: target.ref, objective, ...workflow });
    if (!requireCompletion) return { output: result, log: `Organization seat ${seat.title} routed to local agent.` };
    const task = graphObject(result) && graphObject(result.task) ? result.task : null;
    if (!task || !graphObject(task.status) || task.status.state !== "TASK_STATE_COMPLETED")
      throw new Error("Local agent did not complete the requested work");
    return { output: { state: "completed", taskId: task.id, result: { task: agentTaskResult(task) } }, log: `Local agent ${seat.title} confirmed completion.` };
  }
  if (!requireCompletion) {
    const output = await call("a2a_handoff", { target: target.ref, objective: message, return_immediately: config.wait === false, ...workflow });
    return { output, log: `Organization seat ${seat.title} routed to A2A agent.` };
  }
  const output = await completeA2AHandoff(async (name, args) => {
    requireWorkflowScope(await workflowExecutionContext(context), "exec");
    return call(name, args);
  }, { target: target.ref, objective: message, ...(supplied ? { context: supplied } : {}), ...workflow }, { signal: context.signal });
  return { output, log: `A2A agent ${seat.title} confirmed completion.` };
}
