import type { AgentProfileCatalog, AgentProfileConfig } from "../../../../../lib/contracts/agent-profile.ts";
import type { AgentSessionSummary, AgentToolInfo, PeerSummary, ThreadRecord, ThreadSummary } from "../assistant/assistant-types.ts";
import type { AiConfig } from "../settings/settings-ai-types.ts";
import { EPOCH, HOME, TS } from "./demo-fixtures.ts";
import { json } from "./demo-fs.ts";

// Matches the existing demo/alfa catalog entry and the local assistant stream.
const selectedModel = { provider: "demo", model: "alfa" };
const config: AiConfig = {
  ...selectedModel, hasApiKey: false, apiKeyMasked: "", tokenSaver: "off",
  providers: [{ id: "demo", kind: "custom", hasKey: false, masked: "", models: ["alfa"] }],
};

const summary: ThreadSummary = {
  id: "demo-guide", title: "Offline demo guide", createdAt: EPOCH, updatedAt: EPOCH + 1_000,
};
const messages: ThreadRecord["messages"] = [
  { id: "guide-question", role: "user", text: "What can I explore here?", createdAt: summary.createdAt },
  {
    id: "guide-answer", role: "assistant", createdAt: summary.updatedAt, model: "demo/alfa",
    text: "This is a sample conversation. Open Agents and select Workspace to inspect the demo profile.",
  },
];
const thread: ThreadRecord = { ...summary, messages, history: messages.map(({ role, text }) => ({ role, text })) };

const tool = { name: "vps_status", description: "Sample read-only tool for viewing host status." };
const tools: AgentToolInfo[] = [{ ...tool, scope: "read", approvalRequired: false }];
const profile: AgentProfileConfig = {
  name: "Demo reviewer", avatar: "", instructions: "Inspect the offline sample only.",
  runtime: "mso-readonly", model: selectedModel, tools: [tool.name],
};
const owner = "web:demo-visitor";
const catalog: AgentProfileCatalog = {
  selectedModel, tools: [tool],
  store: {
    version: 1, revision: 1, defaultProfileId: null,
    profiles: [{
      id: "profile_00000000-0000-4000-8000-000000000001", owner, revision: 1,
      createdAt: TS, updatedAt: TS, enabled: false, config: profile,
      history: [{
        revision: 1, at: TS, actor: owner, action: "create", reason: "Offline sample", config: profile, enabled: false,
      }],
    }],
  },
};

// Keep the session identity aligned with the sample report in Resource Explorer.
const session = {
  id: "demo-ops", name: "ops", title: "Platform Ops", source: "alfa", cwd: HOME,
  updatedAt: TS, estimatedTokens: 0, eventCount: 1,
} satisfies AgentSessionSummary;
const sessions = [{
  ...session, label: "ops-platform-ops", createdAt: TS, titleSource: "manual", turnActive: false,
  lifetimeEstimatedTokens: 0, compactThresholdTokens: 0, compactionCount: 0, archiveCount: 0, historyTurns: 0,
}];
const projects = {
  total: 0, hasMore: false, rows: [],
  scan: { truncated: false, truncationReasons: [], scannedRoots: [], skippedRoots: [], skippedProjects: 0 },
};
const emptyMemory = {
  schemaVersion: 1, liveRecords: 0, archivedRecords: 0, totalStructuredRecords: 0, resolvedKeyCount: 0,
  supersededCount: 0, retractedCount: 0, futureScheduledCount: 0, conflictCount: 0,
  correctionDepthDistribution: { zero: 0, one: 0, twoToFive: 0, sixToTwenty: 0, twentyOneToHundred: 0, overHundred: 0 },
  maxCorrectionsPerKey: 0, ledgerBytes: 0, projectionBytes: 0, archiveSegments: 0, archiveBytes: 0,
};

function sessionRead(params: URLSearchParams): Response | undefined {
  const view = params.get("view");
  if (view === "resources") return undefined;
  const id = params.get("id");
  const ref = (params.get("ref") || id || "").trim();
  const missing = () => json({ error: "session_not_found" }, 404);
  if (view === "artifact") {
    const artifactRef = (id || params.get("ref") || "").trim();
    if (!artifactRef || !params.get("action_ref")?.trim()) {
      return json({ error: "session_and_action_reference_required" }, 400);
    }
    return artifactRef === session.id ? json({ error: "artifact_revision_not_found" }, 404) : missing();
  }
  if (view === "graph" && !id) return missing();
  if (ref && ref !== session.id) return missing();
  // The offline report has no underlying session store, graph or monitoring backend.
  if (view || ref) return json({ error: "Session details are unavailable in the offline demo." }, 501);
  const limit = Math.max(1, Math.min(200, Number(params.get("limit")) || 30));
  return json({ sessions: sessions.slice(0, limit) });
}

export function demoAssistantGet(url: URL, disabledAlfaModels: string[] = []): Response | undefined {
  const params = url.searchParams;
  switch (url.pathname) {
    case "/api/config": return json({ ...config, offlineDemo: true, disabledAlfaModels,
      providers: config.providers.map(p => ({ ...p, alfa: { revision: "offline", status: "sample",
        models: ["alfa"], disabled: disabledAlfaModels.includes("demo/alfa") ? ["alfa"] : [], expiresAt: 0 } })),
    });
    case "/api/threads": {
      const id = params.get("id");
      if (!id) return json({ threads: [summary] });
      return id === thread.id ? json(thread) : json({ error: "not_found" }, 404);
    }
    case "/api/v1/agent-profiles": return json(catalog);
    case "/api/v1/agent-sessions": return sessionRead(params);
    case "/api/v1/agent-tools": return json({ scope: "read", tools });
    case "/api/v1/alfa/cockpit": {
      if (params.get("q")?.trim() || params.get("view") === "projects") return json({ projects });
      if (params.get("project")?.trim()) return json({ error: "project not found" }, 404);
      return json({
        model: { ...selectedModel, tokenSaver: config.tokenSaver }, projects, selectedProject: null,
        sessions: [session], localAgents: [], legacyMemoryCount: 0, typedMemory: { telemetry: emptyMemory, records: [] },
      });
    }
    case "/api/v1/alfa/peers": return json({ peers: [] } satisfies { peers: PeerSummary[] });
    default: return undefined;
  }
}
