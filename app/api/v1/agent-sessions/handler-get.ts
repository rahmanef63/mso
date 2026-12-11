import { MsoRequest, MsoResponse } from "@/lib/http/mso-fetch";
import { ownerSessionPage, ownerSessionDetail, ownerSessionGraph } from "@/lib/agent/session-monitor";
import type { AgentSession } from "@/lib/agent/session-types";
import { artifactLocation } from "@/lib/agent/artifact-paths";
import { getSessionContext } from "@/lib/auth/require-session";
import { resolveHistoricalSessionArtifactForOwner } from "@/lib/agent/session-artifact-resolver";
import { jevPreservationStatus } from "@/lib/agent/session-jev-preservation";
import { handleOwnerResources } from "./handler-resources";
import {
  ownerSessionSummaries,
  resolveAgentSessionOwnerRef,
} from "@/lib/agent/session-query";

function sessionResponse({ session }: { session: AgentSession }) {
  return MsoResponse.json({ session: { ...session, artifacts: artifactLocation(session) } });
}

async function ownerPrincipal(): Promise<string | null> {
  const context = await getSessionContext();
  return context?.role === "owner" ? `cli:${context.session.device_id}` : null;
}

function error(cause: unknown): MsoResponse {
  const message = cause instanceof Error ? cause.message : "agent session failed";
  const status =
    message.includes("not_found") || message.includes("not found")
      ? 404
      : message.includes("ambiguous")
        ? 409
        : 400;
  return MsoResponse.json({ error: message.slice(0, 240) }, { status });
}

export async function handleGetAgentSessions(req: MsoRequest) {
  const principal = await ownerPrincipal();
  if (!principal)
    return MsoResponse.json({ error: "owner_role_required" }, { status: 403 });
  const view = req.msoUrl.searchParams.get("view");
  if (view === "resources") return handleOwnerResources(req.msoUrl.searchParams, principal);
  if (view === "artifact") {
    try {
      const ref = String(req.msoUrl.searchParams.get("id") || req.msoUrl.searchParams.get("ref") || "").trim();
      const actionRef = String(req.msoUrl.searchParams.get("action_ref") || "").trim();
      if (!ref || !actionRef) return MsoResponse.json({ error: "session_and_action_reference_required" }, { status: 400 });
      const source = await resolveAgentSessionOwnerRef(ref);
      const result = await resolveHistoricalSessionArtifactForOwner(source, actionRef);
      if (!result?.artifact) return MsoResponse.json({ error: "artifact_revision_not_found" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
      return MsoResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
    } catch (cause) {
      const missing = cause instanceof Error && cause.message === "session_not_found";
      return MsoResponse.json({ error: missing ? "session_not_found" : "artifact_revision_unavailable" }, { status: missing ? 404 : 503, headers: { "Cache-Control": "private, no-store" } });
    }
  }
  if (view === "jev-preservation") {
    try { return MsoResponse.json(await jevPreservationStatus(), { headers: { "Cache-Control": "private, no-store" } }); }
    catch (cause) { return error(cause); }
  }
  if (view === "monitor" || view === "graph") {
    try {
      const id = req.msoUrl.searchParams.get("id");
      const page = Number(req.msoUrl.searchParams.get("page") || 1);
      const result = view === "graph"
        ? (id ? await ownerSessionGraph(id, Number(req.msoUrl.searchParams.get("limit") || 120)) : null)
        : (id ? await ownerSessionDetail(id, page) : await ownerSessionPage(page, req.msoUrl.searchParams.get("includeOffline") === "1", req.msoUrl.searchParams.get("q") || ""));
      return MsoResponse.json(result || { error: "session_not_found" }, { status: result ? 200 : 404, headers: { "Cache-Control": "private, no-store" } });
    } catch (cause) {
      const invalid = cause instanceof Error && ["invalid_session_id", "session search exceeds 200 characters"].includes(cause.message);
      return MsoResponse.json({ error: invalid ? "invalid_monitor_query" : "session_monitor_unavailable" }, { status: invalid ? 400 : 503, headers: { "Cache-Control": "private, no-store" } });
    }
  }
  const ref = (
    req.msoUrl.searchParams.get("ref") ||
    req.msoUrl.searchParams.get("id") ||
    ""
  ).trim();
  if (ref) {
    try {
      return sessionResponse({
        session: await resolveAgentSessionOwnerRef(ref),
      });
    } catch (e) {
      return error(e);
    }
  }
  const limit = Math.max(
    1,
    Math.min(200, Number(req.msoUrl.searchParams.get("limit")) || 30),
  );
  return MsoResponse.json({ sessions: await ownerSessionSummaries(limit) });
}
