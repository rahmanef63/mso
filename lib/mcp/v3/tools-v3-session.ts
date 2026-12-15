import type { CapabilityTool } from "@/lib/capabilities/tool";
import { defineV3Tool } from "@/lib/capabilities/registry";
import { fromLegacyTool, pickStr, stripV3ControlArgs } from "./legacy-delegate";

const SESSION_ID = { type: "string", description: "Conversation-bound MSO session id." };
const SESSION_REF = { type: "string", description: "Human session label, @name, title, or exact id." };
const PROJECT = { type: "string", description: "Exact project id, path, or name." };
const PROJECT_ID = { type: "string", description: "Alias for project." };

const projectMap = (args: Record<string, unknown>) => {
  const next = stripV3ControlArgs(args);
  const project = pickStr(args, "project", "project_id");
  if (project) next.project = project;
  delete next.project_id;
  return next;
};

const sessionRefMap = (args: Record<string, unknown>) => {
  const next = stripV3ControlArgs(args);
  const ref = pickStr(args, "session_id", "session_ref");
  if (ref) next.session_ref = ref;
  delete next.session_id;
  return next;
};

export const V3_SESSION_TOOL: CapabilityTool = defineV3Tool({
  name: "mso_session",
  title: "Agent Session",
  description:
    "Manage durable MSO conversation sessions and their private artifacts. Read the current session, list, open, resume, rename, annotate, and write todos, inspect compact semantic flow and historical action receipts, then list, register, or clean up session-specific screenshots and reports. Actions stay scoped to the authenticated principal and the exact conversation-bound session.",
  category: "session",
  properties: { session_id: SESSION_ID, session_ref: SESSION_REF, project: PROJECT, project_id: PROJECT_ID },
  actions: [
    fromLegacyTool({
      id: "session.current",
      action: "current",
      legacyName: "agent_session_current",
      description: "Return this conversation's durable session summary, context budget, and dynamic temp paths.",
      properties: {},
    }),
    fromLegacyTool({
      id: "session.list",
      action: "list",
      legacyName: "agent_sessions_list",
      description: "List durable MSO sessions owned by this MCP client, newest first.",
      properties: { limit: { type: "number" } },
    }),
    fromLegacyTool({
      id: "session.open",
      action: "open",
      legacyName: "agent_session_open",
      description: "Open or reuse a principal-owned session for a conversation key with an optional project binding.",
      properties: {
        conversation_key: { type: "string", minLength: 1, maxLength: 256 },
        title: { type: "string", maxLength: 120 },
        project: PROJECT,
        project_id: PROJECT_ID,
      },
      mapArgs: projectMap,
    }),
    fromLegacyTool({
      id: "session.resume",
      action: "resume",
      legacyName: "agent_session_resume",
      description: "Recover prior work from a session reference or project, returning safe context and continuation guidance.",
      properties: { session_id: SESSION_ID, session_ref: SESSION_REF, project: PROJECT, project_id: PROJECT_ID },
      mapArgs: projectMap,
    }),
    fromLegacyTool({
      id: "session.rename",
      action: "rename",
      legacyName: "agent_session_rename",
      description: "Manually rename the current conversation-bound session with a locked title.",
      required: ["title"],
      properties: { title: { type: "string" }, session_id: SESSION_ID, session_ref: SESSION_REF },
    }),
    fromLegacyTool({
      id: "session.note",
      action: "note",
      legacyName: "agent_session_note",
      description: "Attach one concise durable note to the current session; never store secrets.",
      required: ["note"],
      properties: { note: { type: "string" } },
    }),
    fromLegacyTool({
      id: "session.flow",
      action: "flow",
      legacyName: "agent_session_flow",
      description: "Read one session as a compact semantic flow with action references and artifacts.",
      properties: {
        session_id: SESSION_ID,
        session_ref: SESSION_REF,
        action_ref: { type: "string" },
        limit: { type: "number" },
      },
      mapArgs: sessionRefMap,
    }),
    fromLegacyTool({
      id: "session.action_resolve",
      action: "action_resolve",
      legacyName: "agent_session_action_resolve",
      description: "Resolve one stable human session action reference such as S3.A4 or E217.",
      required: ["action_ref"],
      properties: {
        session_id: SESSION_ID,
        session_ref: SESSION_REF,
        action_ref: { type: "string" },
        artifact_view: { type: "string", enum: ["metadata", "snapshot", "diff"] },
      },
      mapArgs: sessionRefMap,
    }),
    fromLegacyTool({
      id: "session.todo_write",
      action: "todo_write",
      legacyName: "todo_write",
      description: "Replace the session todo list with the full updated list of items.",
      required: ["todos"],
      properties: {
        todos: { type: "array", items: { type: "object" } },
        session_id: SESSION_ID,
      },
    }),
    fromLegacyTool({
      id: "session.artifacts.list",
      action: "artifacts.list",
      legacyName: "session_artifacts",
      description: "List this session's private artifacts or read one artifact_id as an image or JSON.",
      properties: {
        session_id: SESSION_ID,
        artifact_id: { type: "string" },
        offset: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
    }),
    fromLegacyTool({
      id: "session.artifacts.register",
      action: "artifacts.register",
      legacyName: "session_artifact_register",
      description: "Register 1-40 staging screenshots or JSON reports for this session with hashes and manifest.",
      required: ["project", "files"],
      properties: {
        project: { type: "string", maxLength: 80 },
        environment: { type: "string", maxLength: 32 },
        producer: { type: "string", enum: ["playwright", "camoufox", "mso", "other"] },
        files: { type: "array", items: { type: "object" } },
      },
    }),
    fromLegacyTool({
      id: "session.artifacts.cleanup",
      action: "artifacts.cleanup",
      legacyName: "session_artifacts_cleanup",
      description: "Preview or remove expired dormant artifact folders; dry_run defaults true.",
      properties: { dry_run: { type: "boolean" } },
    }),
  ],
});
