import { saveSessionArtifact } from "@/lib/agent/artifacts";
import { ownedArtifactSession } from "@/lib/agent/artifact-session";
import type { CapabilityRunContext } from "@/lib/capabilities/tool";
import type { WorkflowGraph } from "@/lib/contracts/workflow-graph";
import { requireWorkflowScope } from "./graph-authority";
import { receiptRedactor } from "./receipt-redaction";
import { workflowSecretValues } from "./variables";

export async function saveWorkflowReport(
  config: Record<string, unknown>,
  graph: WorkflowGraph,
  context: CapabilityRunContext,
) {
  requireWorkflowScope(context, "exec");
  const principal = context.principal ?? context.actor;
  const owner = await ownedArtifactSession(principal, context.sessionId);
  if (!Object.hasOwn(config, "value") || config.value === undefined)
    throw new Error("Saving a report requires an explicit output value");
  const redactor = receiptRedactor(await workflowSecretValues(principal!));
  const value = redactor.value(config.value);
  const artifact = await saveSessionArtifact(owner, Buffer.from(JSON.stringify({ result: value }, null, 2)), {
    project: graph.metadata.project || graph.name,
    feature: graph.name,
    producer: "mso",
    workflowId: graph.id,
  });
  return { output: { artifactId: artifact.id, sessionId: owner.id, filename: artifact.filename }, log: "Report saved to Explorer." };
}
