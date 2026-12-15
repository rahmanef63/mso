import type { CapabilityTool } from "@/lib/capabilities/tool";
import { defineV3Tool } from "@/lib/capabilities/registry";
import { fromLegacyTool, pickStr, stripV3ControlArgs } from "./legacy-delegate";

const PROJECT = { type: "string", description: "Exact project id, path, or name." };
const PROJECT_ID = { type: "string", description: "Alias for project." };
const SUBAGENT_PROPS = {
  objective: { type: "string" },
  name: { type: "string" },
  max_scope: { type: "string", enum: ["read", "write", "exec"] },
  max_turns: { type: "number" },
  timeout_ms: { type: "number" },
  context: { type: "string" },
  model: { type: "string" },
  provider: { type: "string" },
};

const projectMap = (args: Record<string, unknown>) => {
  const next = stripV3ControlArgs(args);
  const project = pickStr(args, "project", "project_id");
  if (project) next.project = project;
  delete next.project_id;
  return next;
};

const standbyMap = (args: Record<string, unknown>) => {
  const next = stripV3ControlArgs(args);
  const mode = pickStr(args, "mode", "standby_action");
  if (mode) next.mode = mode;
  delete next.standby_action;
  return next;
};

export const V3_AGENT_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_agent",
  title: "Agent Delegation",
  description:
    "Delegate and coordinate agent work from this MSO session. Run or start isolated subagents, inspect and cancel background jobs, send tasks to a selected project agent, and operate same-owner local session agents through listing, durable standby, messages, requests, replies, inbox reads, and acknowledgements. Every action preserves the conversation session boundary, principal ownership, and delegated scope limits.",
  category: "agent",
  properties: { project: PROJECT, project_id: PROJECT_ID, target: { type: "string" }, objective: { type: "string" } },
  actions: [
    fromLegacyTool({
      id: "agent.subagent.run",
      action: "subagent.run",
      legacyName: "agent_subagent_run",
      description: "Run one foreground focused subagent inside the current durable session.",
      required: ["objective"],
      properties: SUBAGENT_PROPS,
    }),
    fromLegacyTool({
      id: "agent.subagent.start",
      action: "subagent.start",
      legacyName: "agent_subagent_start",
      description: "Start one background focused subagent and return its job id immediately.",
      required: ["objective"],
      properties: SUBAGENT_PROPS,
    }),
    fromLegacyTool({
      id: "agent.subagent.status",
      action: "subagent.status",
      legacyName: "agent_subagent_status",
      description: "Read one background subagent job owned by this client, or list recent jobs.",
      properties: { job_id: { type: "string" } },
    }),
    fromLegacyTool({
      id: "agent.subagent.cancel",
      action: "subagent.cancel",
      legacyName: "agent_subagent_cancel",
      description: "Cancel one still-running background subagent job owned by this client.",
      required: ["job_id"],
      properties: { job_id: { type: "string" } },
    }),
    fromLegacyTool({
      id: "agent.project.run",
      action: "project.run",
      legacyName: "project_agent_run",
      description: "Send one focused task to the project agent runtime, waiting or returning immediately.",
      required: ["message"],
      properties: {
        project: PROJECT,
        project_id: PROJECT_ID,
        message: { type: "string", minLength: 1, maxLength: 100000 },
        wait: { type: "boolean" },
        plan_mode: { type: "boolean" },
        max_scope: { type: "string", enum: ["read", "write", "exec"] },
        max_turns: { type: "number", minimum: 1, maximum: 48 },
        timeout_ms: { type: "number", minimum: 1000, maximum: 120000 },
      },
      mapArgs: projectMap,
    }),
    fromLegacyTool({
      id: "agent.project.status",
      action: "project.status",
      legacyName: "project_agent_status",
      description: "Get the status and result of one project agent message owned by this client.",
      required: ["message_id"],
      properties: { message_id: { type: "string" }, project: PROJECT, project_id: PROJECT_ID },
      mapArgs: projectMap,
    }),
    fromLegacyTool({
      id: "agent.local.list",
      action: "local.list",
      legacyName: "local_agents_list",
      description: "List same-owner MSO session agents on this host with presence and standby state.",
      properties: { include_offline: { type: "boolean" } },
    }),
    fromLegacyTool({
      id: "agent.local.standby",
      action: "local.standby",
      legacyName: "local_agent_standby",
      description: "Arm or stop durable server-native standby for this exact conversation session.",
      properties: {
        mode: { type: "string", enum: ["listen", "stop"] },
        standby_action: { type: "string", enum: ["listen", "stop"] },
      },
      mapArgs: standbyMap,
    }),
    fromLegacyTool({
      id: "agent.local.send",
      action: "local.send",
      legacyName: "local_agent_message_send",
      description: "Send one explicit text message or task to another same-owner session agent.",
      required: ["target", "message"],
      properties: {
        target: { type: "string" },
        message: { type: "string" },
        kind: { type: "string", enum: ["message", "task"] },
        intent: { type: "string", enum: ["notify", "request"] },
        requires_user_relay: { type: "boolean" },
      },
    }),
    fromLegacyTool({
      id: "agent.local.request",
      action: "local.request",
      legacyName: "local_agent_request",
      description: "Run an explicit objective against another same-owner durable session agent.",
      required: ["target", "objective"],
      properties: { target: { type: "string" }, objective: { type: "string" } },
    }),
    fromLegacyTool({
      id: "agent.local.request_wait",
      action: "local.request_wait",
      legacyName: "local_agent_request_wait",
      description: "Wait a bounded interval for the correlated reply to one exact local-agent request.",
      required: ["request_message_id"],
      properties: { request_message_id: { type: "string" }, timeout_ms: { type: "number", minimum: 0, maximum: 30000 } },
    }),
    fromLegacyTool({
      id: "agent.local.reply",
      action: "local.reply",
      legacyName: "local_agent_reply",
      description: "Reply to one exact correlated local-agent request in this session's inbox.",
      required: ["reply_to_message_id", "message"],
      properties: {
        reply_to_message_id: { type: "string" },
        message: { type: "string" },
        kind: { type: "string", enum: ["message", "task"] },
      },
    }),
    fromLegacyTool({
      id: "agent.local.inbox",
      action: "local.inbox",
      legacyName: "local_agent_inbox",
      description: "Read durable local-agent messages for this exact session, with optional bounded wait.",
      properties: {
        include_read: { type: "boolean" },
        limit: { type: "number" },
        acknowledge: { type: "boolean" },
        wait_ms: { type: "number", minimum: 0, maximum: 20000 },
      },
    }),
    fromLegacyTool({
      id: "agent.local.inbox_ack",
      action: "local.inbox_ack",
      legacyName: "local_agent_inbox_acknowledge",
      description: "Mark exact inbox message ids read for this session; requires write scope.",
      required: ["message_ids"],
      properties: { message_ids: { type: "array", items: { type: "string" } } },
    }),
  ],
});
