import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import {
  discoverA2AAgent,
  getA2ATask,
  listA2AAgents,
  listA2AInboundTokens,
  listA2AOutboundCredentials,
  listA2ATasksOwner,
  listA2ALocalSessions,
  resolveA2ALocalSession,
  resolveA2AAgent,
} from "@/lib/a2a";
import { a2aInboundConfig } from "@/lib/a2a/inbound-config";
import { readAuditTail } from "@/lib/host/audit-api";
import { a2aLimited, a2aOwnerContext, a2aRouteError } from "./route-shared";

export async function handleA2AGetRoute(req: MsoRequest) {
  const context = await a2aOwnerContext();
  if (!context)
    return MsoResponse.json({ error: "owner_role_required" }, { status: 403 });
  try {
    return await handleA2AGet(req, context.session.device_id || "owner");
  } catch (error) {
    return a2aRouteError(error);
  }
}

export async function handleA2AGet(req: MsoRequest, actor: string) {
  const action = req.msoUrl.searchParams.get("action") || "list";
  if (action === "list")
    return MsoResponse.json({ agents: await listA2AAgents() });
  if (action === "state") {
    const [agents, credentials, inboundTokens, tasks, activity] =
      await Promise.all([
        listA2AAgents(),
        listA2AOutboundCredentials(),
        listA2AInboundTokens(),
        listA2ATasksOwner(50),
        readAuditTail({ prefix: "a2a.", limit: 50 }),
      ]);
    return MsoResponse.json({
      inbound: a2aInboundConfig(),
      agents,
      credentials,
      inboundTokens,
      tasks,
      activity,
    });
  }
  if (action === "local-sessions") {
    return MsoResponse.json({ sessions: await listA2ALocalSessions(200) });
  }
  if (action === "local-inbox") {
    const ref = req.msoUrl.searchParams.get("session") || "";
    if (!ref)
      return MsoResponse.json({ error: "session_required" }, { status: 400 });
    const session = await resolveA2ALocalSession(ref);
    const tasks = (await listA2ATasksOwner(100)).filter(
      (task) => task.targetSessionId === session.id,
    );
    return MsoResponse.json({ session, tasks });
  }
  if (action === "credentials") {
    const agentId = req.msoUrl.searchParams.get("agentId") || undefined;
    return MsoResponse.json({
      credentials: await listA2AOutboundCredentials(agentId),
      inboundTokens: await listA2AInboundTokens(),
    });
  }
  if (action === "activity") {
    return MsoResponse.json({
      activity: await readAuditTail({ prefix: "a2a.", limit: 100 }),
    });
  }
  if (action === "discover") {
    if (a2aLimited(actor, action, 20))
      return MsoResponse.json({ error: "too_many_requests" }, { status: 429 });
    const url = req.msoUrl.searchParams.get("url") || "";
    return url
      ? MsoResponse.json(await discoverA2AAgent(url, undefined, "exec"))
      : MsoResponse.json({ error: "url_required" }, { status: 400 });
  }
  if (action === "task") {
    if (a2aLimited(actor, action, 60))
      return MsoResponse.json({ error: "too_many_requests" }, { status: 429 });
    const target = req.msoUrl.searchParams.get("target") || "";
    const taskId = req.msoUrl.searchParams.get("taskId") || "";
    const historyLength = Math.max(
      0,
      Math.min(
        100,
        Number(req.msoUrl.searchParams.get("historyLength")) || 10,
      ),
    );
    if (!target || !taskId)
      return MsoResponse.json(
        { error: "target_and_taskId_required" },
        { status: 400 },
      );
    return MsoResponse.json(
      await getA2ATask(await resolveA2AAgent(target, "exec"), taskId, historyLength),
    );
  }
  return MsoResponse.json({ error: "unknown_action" }, { status: 400 });
}
