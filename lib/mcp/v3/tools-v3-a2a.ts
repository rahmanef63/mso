import type { CapabilityTool } from "@/lib/capabilities/tool";
import { defineV3Tool } from "@/lib/capabilities/registry";
import { fromLegacyTool } from "./legacy-delegate";

const TARGET = { type: "string", description: "Registered A2A alias or id, or public Agent Card URL." };
const URL = { type: "string", description: "Public agent origin or direct Agent Card URL." };
const TASK_ID = { type: "string", description: "A2A task id." };

export const V3_A2A_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_a2a",
  title: "A2A Agents",
  description:
    "Discover, register, and work with A2A v1 agents from this MSO host. List registered agents, validate public Agent Cards, manage local registry entries, send explicit messages, fetch or cancel remote tasks, and hand off an objective with caller-supplied context. Hidden session history is never shared; actions enforce read, write, and exec scopes per remote target.",
  category: "a2a",
  properties: { target: TARGET, url: URL, task_id: TASK_ID },
  actions: [
    fromLegacyTool({
      id: "a2a.list",
      action: "list",
      legacyName: "a2a_agents_list",
      description: "List A2A v1 agents registered on this MSO host.",
      properties: {},
    }),
    fromLegacyTool({
      id: "a2a.discover",
      action: "discover",
      legacyName: "a2a_agent_discover",
      description: "Discover and validate a public A2A v1 Agent Card.",
      required: ["url"],
      properties: { url: URL },
    }),
    fromLegacyTool({
      id: "a2a.register",
      action: "register",
      legacyName: "a2a_agent_register",
      description: "Register or refresh one public A2A v1 agent in the host registry.",
      required: ["url"],
      properties: { url: URL, alias: { type: "string" } },
    }),
    fromLegacyTool({
      id: "a2a.remove",
      action: "remove",
      legacyName: "a2a_agent_remove",
      description: "Remove one registered A2A agent alias or id from the host registry.",
      required: ["target"],
      properties: { target: { type: "string" } },
    }),
    fromLegacyTool({
      id: "a2a.send",
      action: "send",
      legacyName: "a2a_message_send",
      description: "Send one explicit text message to a public A2A v1 agent.",
      required: ["target", "message"],
      properties: {
        target: TARGET,
        message: { type: "string" },
        context_id: { type: "string" },
        task_id: TASK_ID,
        return_immediately: { type: "boolean" },
      },
    }),
    fromLegacyTool({
      id: "a2a.task_get",
      action: "task_get",
      legacyName: "a2a_task_get",
      description: "Read the latest state of an A2A v1 task.",
      required: ["target", "task_id"],
      properties: { target: TARGET, task_id: TASK_ID, history_length: { type: "number" } },
    }),
    fromLegacyTool({
      id: "a2a.task_cancel",
      action: "task_cancel",
      legacyName: "a2a_task_cancel",
      description: "Request cancellation of one in-progress A2A v1 task.",
      required: ["target", "task_id"],
      properties: { target: TARGET, task_id: TASK_ID },
    }),
    fromLegacyTool({
      id: "a2a.handoff",
      action: "handoff",
      legacyName: "a2a_handoff",
      description: "Delegate an explicit objective plus optional caller-supplied context to another A2A v1 agent.",
      required: ["target", "objective"],
      properties: {
        target: TARGET,
        objective: { type: "string" },
        context: { type: "string" },
        return_immediately: { type: "boolean" },
      },
    }),
  ],
});
