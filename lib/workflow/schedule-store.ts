import { validateWorkflowSchedule } from "@/lib/contracts/workflow-schedule";
import { reviseGraph } from "./graph-store";

/**
 * Change only the "when" of one saved schedule. The action nodes, pinned organization targets and
 * node positions stay exactly as saved, and the caller's expected revision is still enforced by
 * `reviseGraph`.
 */
export function setWorkflowScheduleConfig(principal: string, id: string, revision: string, nodeId: string, config: Record<string, unknown>) {
  return reviseGraph(principal, id, revision, "update", (current) => {
    if (current.status !== "active") throw new Error("workflow must be active to change its schedule");
    if (!current.nodes.some(node => node.id === nodeId && node.type === "schedule")) throw new Error("schedule node not found");
    validateWorkflowSchedule(config, current.metadata.timezone || "UTC");
    const nodes = current.nodes.map(node => node.id !== nodeId ? node : {
      id: node.id, name: node.name, type: node.type, config, position: node.position, ...(node.disabled ? { disabled: true } : {}),
    });
    return { ...current, nodes };
  });
}
