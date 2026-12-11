import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { getSessionContext } from "@/lib/auth/require-session";
import { createAgentSession } from "@/lib/agent/session-store";
import { readSetupJson } from "@/lib/infra/setup-http";
import { flowCatalog } from "@/lib/workflow/automation-catalog";
import { flowStatus } from "@/lib/workflow/automation-engine";
import { executeCapabilityCall } from "@/lib/capabilities/execute";
import { maxScope } from "@/lib/mcp/scope";
import { TOOLS_BY_NAME } from "@/lib/mcp/tools";
import { msoCapabilityRuntime } from "@/lib/mcp/capability-runtime";

const headers = { "Cache-Control": "no-store, private" };
const fail = (e: unknown) =>
  MsoResponse.json(
    { error: e instanceof Error ? e.message.slice(0, 300) : "flow failed" },
    { status: 400, headers },
  );

export async function handleGetFlows(req: MsoRequest): Promise<Response> {
  const auth = await getSessionContext();
  if (auth?.role !== "owner") return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  try {
    const q = req.msoUrl.searchParams;
    if (q.has("run_id")) {
      return MsoResponse.json(
        await flowStatus(q.get("run_id")!, { principal: "cli:" + auth.session.device_id, scope: maxScope() }, Number(q.get("wait_ms")) || 0),
        { headers },
      );
    }
    const { project, flows, revision } = await flowCatalog(q.get("project") ?? "", q.get("flow") || undefined);
    return MsoResponse.json({ project: project.id, flows, revision }, { headers });
  } catch (e) {
    return fail(e);
  }
}

export async function handlePostFlows(req: MsoRequest): Promise<Response> {
  const auth = await getSessionContext();
  if (auth?.role !== "owner") return MsoResponse.json({ error: "owner_required" }, { status: 403, headers });
  try {
    const { action = "run", ...args } = await readSetupJson(req);
    const name = action === "run" ? "flow_run" : action === "upsert" || action === "delete" ? "flow_manage" : "";
    if (!name) throw new Error("unknown flow action");
    const principal = "cli:" + auth.session.device_id;
    const session = await createAgentSession(principal, "cli", {
      title: "Automation: " + String(args.flow ?? ""),
      titleSource: "auto",
    });
    const outcome = await executeCapabilityCall({
      tool: TOOLS_BY_NAME.get(name)!,
      args: { ...args, ...(action === "run" ? {} : { action }) },
      actor: principal,
      scope: maxScope(),
      context: {
        principal,
        sessionId: session.id,
        authorizationGrant: { kind: "device", session: auth.session },
        capabilities: msoCapabilityRuntime,
      },
    });
    if (outcome.kind !== "success") throw new Error(outcome.message);
    return MsoResponse.json(outcome.result, { headers });
  } catch (e) {
    return fail(e);
  }
}
