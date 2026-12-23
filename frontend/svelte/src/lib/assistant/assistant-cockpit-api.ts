import { ApiError } from "../host-api.ts";
import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import {
  deleteThreadRecord,
  fetchJsonSafe,
  isDemoStub,
  isRecord,
  listThreads,
  loadThreadById,
  renameThreadRecord,
  saveThreadRecord,
} from "./assistant-threads-api.ts";
import type {
  AgentProfileRunOutput,
  AgentProfileSummary,
  AgentSessionSummary,
  AgentToolInfo,
  CockpitSnapshot,
  EndpointStatus,
  LocalAgentSummary,
} from "./assistant-types.ts";

export { deleteThreadRecord, listThreads, loadThreadById, renameThreadRecord, saveThreadRecord };

export async function readInspector(signal: AbortSignal, fetcher: typeof fetch, bridge: ShellBridge) {
  const [profiles, tools, sessions, cockpit] = await Promise.all([
    listAgentProfiles(signal, fetcher, bridge), listAgentTools(signal, fetcher, bridge),
    listAgentSessions(signal, fetcher, bridge), readCockpitSnapshot(signal, fetcher, bridge),
  ]);
  return {
    profiles: profiles.profiles, profilesStatus: profiles.status, profilesNote: profiles.note,
    tools: tools.tools, toolsScope: tools.scope, toolsStatus: tools.status, toolsNote: tools.note,
    sessions: sessions.sessions, sessionsStatus: sessions.status, sessionsNote: sessions.note,
    cockpit: cockpit.snapshot,
    localAgentsStatus: cockpit.status === "ready" && !cockpit.snapshot?.localAgents ? "offline" : cockpit.status,
  };
}

const PROFILE_RUN_TIMEOUT_MS = 65_000;

export async function listAgentProfiles(
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<{ profiles: AgentProfileSummary[]; defaultProfileId: string | null; status: EndpointStatus; note: string | null }> {
  const res = await fetchJsonSafe("GET", "/api/v1/agent-profiles", signal, fetcher, bridge);
  if (!res.ok) return { profiles: [], defaultProfileId: null, status: res.status, note: res.note };
  if (isDemoStub(res.data)) return { profiles: [], defaultProfileId: null, status: "offline", note: "Saved profiles require a live owner host." };
  if (!isRecord(res.data) || !isRecord(res.data.store) || !Array.isArray(res.data.store.profiles)) {
    return { profiles: [], defaultProfileId: null, status: "offline", note: "Profiles catalog unavailable." };
  }
  const defaultId = typeof res.data.store.defaultProfileId === "string" ? res.data.store.defaultProfileId : null;
  const profiles: AgentProfileSummary[] = [];
  for (const row of res.data.store.profiles) {
    if (!isRecord(row) || typeof row.id !== "string" || !isRecord(row.config)) continue;
    const cfg = row.config;
    const modelRec = isRecord(cfg.model) ? cfg.model : {};
    profiles.push({
      id: row.id,
      revision: typeof row.revision === "number" ? row.revision : 1,
      enabled: row.enabled !== false,
      isDefault: row.id === defaultId,
      name: typeof cfg.name === "string" && cfg.name.trim() ? cfg.name.trim() : row.id,
      avatar: typeof cfg.avatar === "string" ? cfg.avatar : "",
      instructions: typeof cfg.instructions === "string" ? cfg.instructions : "",
      runtime: typeof cfg.runtime === "string" ? cfg.runtime : "mso-readonly",
      model: {
        provider: typeof modelRec.provider === "string" ? modelRec.provider : "",
        model: typeof modelRec.model === "string" ? modelRec.model : "",
      },
      tools: Array.isArray(cfg.tools) ? cfg.tools.filter((t): t is string => typeof t === "string") : [],
    });
  }
  return { profiles, defaultProfileId: defaultId, status: "ready", note: null };
}

export async function runSavedProfile(
  input: { profileId: string; profileRevision: number; prompt: string },
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<AgentProfileRunOutput> {
  const res = await fetchJsonSafe("POST", "/api/v1/agent-profiles/run", signal, fetcher, bridge, input, PROFILE_RUN_TIMEOUT_MS);
  if (!res.ok) throw new ApiError(res.note, res.httpStatus || 502);
  const invalid = () => new ApiError("MSO could not confirm the run. Check agent sessions before retrying.", 502);
  const run = res.data;
  if (!isRecord(run) || typeof run.text !== "string" || typeof run.runId !== "string" || !run.runId.trim()
    || run.profileId !== input.profileId || run.profileRevision !== input.profileRevision
    || (run.status !== "completed" && run.status !== "partial") || !Array.isArray(run.toolCalls)
    || typeof run.rounds !== "number" || !Number.isSafeInteger(run.rounds) || run.rounds < 0) throw invalid();
  const calls = run.toolCalls.map((call) => {
    if (!isRecord(call) || typeof call.name !== "string" || !call.name.trim() || typeof call.ok !== "boolean") throw invalid();
    return { name: call.name, ok: call.ok };
  });
  return {
    runId: run.runId, profileId: input.profileId, profileRevision: input.profileRevision,
    status: run.status, text: run.text, rounds: run.rounds, toolCalls: calls,
  };
}

export async function listAgentTools(
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<{ scope: string; tools: AgentToolInfo[]; status: EndpointStatus; note: string | null }> {
  const res = await fetchJsonSafe("GET", "/api/v1/agent-tools", signal, fetcher, bridge);
  if (!res.ok) return { scope: "", tools: [], status: res.status, note: res.note };
  if (isDemoStub(res.data)) return { scope: "demo", tools: [], status: "offline", note: "Host tool inventory requires a live owner host." };
  if (!isRecord(res.data) || !Array.isArray(res.data.tools)) return { scope: "", tools: [], status: "offline", note: "Tools catalog unavailable." };
  const tools: AgentToolInfo[] = [];
  for (const row of res.data.tools) {
    if (!isRecord(row) || typeof row.name !== "string" || !row.name.trim()) continue;
    tools.push({
      name: row.name.trim(),
      description: typeof row.description === "string" ? row.description : "",
      scope: typeof row.scope === "string" ? row.scope : "read",
      approvalRequired: row.approvalRequired === true,
    });
  }
  return { scope: typeof res.data.scope === "string" ? res.data.scope : "read", tools, status: "ready", note: null };
}

export async function listAgentSessions(
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(), limit = 20,
): Promise<{ sessions: AgentSessionSummary[]; status: EndpointStatus; note: string | null }> {
  const res = await fetchJsonSafe("GET", `/api/v1/agent-sessions?limit=${limit}`, signal, fetcher, bridge);
  if (!res.ok) return { sessions: [], status: res.status, note: res.note };
  if (isDemoStub(res.data)) return { sessions: [], status: "offline", note: "Agent sessions require a live owner host." };
  if (!isRecord(res.data) || !Array.isArray(res.data.sessions)) return { sessions: [], status: "offline", note: "Sessions list unavailable." };
  const sessions: AgentSessionSummary[] = [];
  for (const row of res.data.sessions) {
    if (!isRecord(row) || typeof row.id !== "string") continue;
    sessions.push({
      id: row.id,
      ...(typeof row.name === "string" ? { name: row.name } : {}),
      ...(typeof row.source === "string" ? { source: row.source } : {}),
      ...(typeof row.title === "string" ? { title: row.title } : {}),
      ...(typeof row.updatedAt === "string" || typeof row.updatedAt === "number" ? { updatedAt: row.updatedAt } : {}),
      ...(typeof row.cwd === "string" ? { cwd: row.cwd } : {}),
      ...(typeof row.estimatedTokens === "number" ? { estimatedTokens: row.estimatedTokens } : {}),
      ...(typeof row.eventCount === "number" ? { eventCount: row.eventCount } : {}),
    });
  }
  return { sessions, status: "ready", note: null };
}

function normalizeLocalAgents(rows: unknown[]): LocalAgentSummary[] {
  const agents = new Map<string, LocalAgentSummary>();
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== "string" || !row.id.trim()) continue;
    if (typeof row.name !== "string" || !row.name.trim()) continue;
    const status = row.status;
    const seen = typeof row.lastSeenAt === "string" ? Date.parse(row.lastSeenAt) : NaN;
    agents.set(row.id, {
      id: row.id, name: row.name.trim(),
      status: status === "ready" || status === "busy" || status === "idle"
        || status === "offline" || status === "ended" ? status : "unknown",
      consumerConnected: row.consumerConnected === true, actionable: row.actionable === true,
      ...(Number.isFinite(seen) ? { lastSeenAt: seen } : {}),
    });
  }
  return [...agents.values()];
}

export async function readCockpitSnapshot(
  signal: AbortSignal, fetcher = fetch, bridge: ShellBridge = detectShellBridge(),
): Promise<{ snapshot: CockpitSnapshot | null; status: EndpointStatus }> {
  const res = await fetchJsonSafe("GET", "/api/v1/alfa/cockpit", signal, fetcher, bridge);
  if (!res.ok || isDemoStub(res.data) || !isRecord(res.data)) return { snapshot: null, status: res.ok ? "offline" : res.status };
  const modelRec = isRecord(res.data.model) ? res.data.model : null;
  const projectsRec = isRecord(res.data.projects) ? res.data.projects : null;
  const sessions = Array.isArray(res.data.sessions) ? res.data.sessions : [];
  const agents = Array.isArray(res.data.localAgents) ? normalizeLocalAgents(res.data.localAgents) : undefined;
  return {
    status: "ready",
    snapshot: {
      ...(modelRec && typeof modelRec.model === "string"
        ? {
            model: {
              provider: typeof modelRec.provider === "string" ? modelRec.provider : "",
              model: modelRec.model,
              ...(typeof modelRec.tokenSaver === "string" ? { tokenSaver: modelRec.tokenSaver } : {}),
            },
          }
        : {}),
      projectCount: typeof projectsRec?.total === "number" ? projectsRec.total : 0,
      localAgentCount: agents?.length ?? 0, localAgents: agents,
      legacyMemoryCount: typeof res.data.legacyMemoryCount === "number" ? res.data.legacyMemoryCount : 0,
      activeSessions: sessions.length,
    },
  };
}
