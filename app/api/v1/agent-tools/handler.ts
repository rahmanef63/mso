import { MsoResponse } from "@/lib/http/mso-fetch";
import { matchesAgentApproval } from "@/lib/agent/approval.mjs";
import { getAgentSession } from "@/lib/agent/session-store";
import { getSessionContext } from "@/lib/auth/require-session";
import { dispatch } from "@/lib/mcp/dispatch";
import { maxScope, allows } from "@/lib/mcp/scope";
import { TOOLS } from "@/lib/mcp/tools";

async function ownerContext() {
  const context = await getSessionContext();
  return context?.role === "owner" ? context : null;
}

export async function handleGetAgentTools(): Promise<Response> {
  const context = await ownerContext();
  if (!context) return MsoResponse.json({ error: "owner_role_required" }, { status: 403 });
  const scope = maxScope();
  const listed = await dispatch({ id: "cli-list", method: "tools/list" }, scope, `cli:${context.session.device_id}`);
  const result = (listed.result ?? {}) as { tools?: Array<Record<string, unknown>>; _meta?: unknown };
  const tools = (result.tools ?? []).map((tool) => {
    const name = String(tool.name ?? "");
    const def = TOOLS.find((entry) => entry.name === name);
    return { ...tool, scope: def?.scope ?? "read", approvalRequired: def ? def.scope !== "read" : false };
  });
  return MsoResponse.json({ scope, tools, _meta: result._meta });
}

export async function handlePostAgentTools(req: Request): Promise<Response> {
  const context = await ownerContext();
  if (!context) return MsoResponse.json({ error: "owner_role_required" }, { status: 403 });
  let body: { name?: string; input?: Record<string, unknown>; approved?: boolean; approvalDigest?: string; sessionId?: string };
  try {
    body = await req.json();
  } catch {
    return MsoResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const name = String(body.name ?? "");
  const tool = TOOLS.find((entry) => entry.name === name);
  if (!tool) return MsoResponse.json({ error: `unknown tool: ${name}` }, { status: 404 });
  const principal = `cli:${context.session.device_id}`;
  const sessionId = String(body.sessionId ?? "").trim();
  if (!sessionId) return MsoResponse.json({ error: "agent_session_required" }, { status: 400 });
  let agentSession;
  try {
    agentSession = await getAgentSession(principal, sessionId);
  } catch {
    return MsoResponse.json({ error: "invalid_agent_session" }, { status: 400 });
  }
  if (!agentSession || agentSession.source !== "cli") {
    return MsoResponse.json({ error: "agent_session_not_found" }, { status: 404 });
  }
  const scope = maxScope();
  if (!allows(scope, tool.scope))
    return MsoResponse.json({ error: `deployment scope ${scope} does not allow ${tool.scope}` }, { status: 403 });
  if (tool.scope !== "read") {
    if (body.approved !== true)
      return MsoResponse.json({ error: "explicit_agent_approval_required", tool: name, scope: tool.scope }, { status: 409 });
    if (!matchesAgentApproval(name, body.input ?? {}, body.approvalDigest)) {
      return MsoResponse.json({ error: "agent_approval_payload_mismatch", tool: name, scope: tool.scope }, { status: 409 });
    }
  }
  const rpc = await dispatch(
    { id: "cli-call", method: "tools/call", params: { name, arguments: body.input ?? {} } },
    scope,
    principal,
    { principal, sessionId, authorizationGrant: { kind: "device", session: context.session } },
  );
  const result = (rpc.result ?? {}) as { content?: Array<{ type?: string; text?: string }>; isError?: boolean };
  if ((rpc as { error?: unknown }).error) return MsoResponse.json(rpc, { status: 400 });
  const text = (result.content ?? []).filter((row) => row.type === "text").map((row) => row.text ?? "").join("\n");
  return MsoResponse.json({ ok: !result.isError, result: text || JSON.stringify(result.content ?? []), isError: Boolean(result.isError) });
}
