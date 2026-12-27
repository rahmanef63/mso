import type { AssistantModel, AssistantWireMessage } from "./assistant-api.ts";

export type EndpointStatus = "idle" | "loading" | "ready" | "restricted" | "offline";

export type AssistantToolCall = {
  id: string;
  name: string;
  input?: unknown;
  status: "running" | "done" | "error" | "requested";
  detail?: string;
};

export type AssistantMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  reasoning?: string;
  error?: string;
  createdAt?: number;
  profileName?: string;
  toolCalls?: AssistantToolCall[];
  recipient?: { kind: "owner" | "alfa" | "agent" | "peer"; id: string; label: string };
  status?: string;
  model?: string;
  taskId?: string;
  updatedAt?: number;
};

export type ThreadSummary = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
};

export type ThreadRecord = ThreadSummary & {
  messages: AssistantMessage[];
  history: AssistantWireMessage[];
};

export type AgentProfileSummary = {
  id: string;
  revision: number;
  enabled: boolean;
  isDefault: boolean;
  name: string;
  avatar: string;
  instructions: string;
  runtime: string;
  model: { provider: string; model: string };
  tools: string[];
};

export type AgentProfileRunOutput = {
  runId: string;
  profileId: string;
  profileRevision: number;
  status: "completed" | "partial";
  text: string;
  rounds: number;
  toolCalls: Array<{ name: string; ok: boolean }>;
};

export type AgentToolInfo = {
  name: string;
  description: string;
  scope: string;
  approvalRequired: boolean;
};

export type AgentSessionSummary = {
  id: string;
  name?: string;
  source?: string;
  title?: string;
  updatedAt?: string | number;
  cwd?: string;
  estimatedTokens?: number;
  eventCount?: number;
};

export type LocalAgentSummary = {
  id: string;
  name: string;
  status: "ready" | "busy" | "idle" | "ended" | "offline" | "unknown";
  consumerConnected: boolean;
  actionable: boolean;
  lastSeenAt?: number;
};

export type CockpitSnapshot = {
  model?: { provider: string; model: string; tokenSaver?: string };
  projectCount: number;
  localAgentCount: number;
  localAgents?: LocalAgentSummary[];
  legacyMemoryCount: number;
  activeSessions: number;
};

export type PlaybookPreset = {
  id: string;
  name: string;
  summary: string;
  instructions: string;
  starters: string[];
};

export type LiveActivityRow = {
  label: string;
  state: "running" | "done" | "error";
  toolName?: string;
  toolCount: number;
};

export type DrawerTab = "summary" | "profiles" | "playbooks" | "tools" | "sessions";

export type RoomPage = "chat" | "agents" | "activity";
export type PeerSummary = { id: string; alias: string; available: boolean };

export type AssistantState = {
  peers?: PeerSummary[];
  peersStatus?: EndpointStatus;
  models: AssistantModel[];
  modelsLoading: boolean;
  /** False once the host reports that no AI provider is connected. */
  providerReady: boolean;
  selectedModel: string;
  selectedRevision?: string;
  messages: AssistantMessage[];
  streaming: boolean;
  error: string | null;
  threads: ThreadSummary[];
  threadsStatus: EndpointStatus;
  threadsNote: string | null;
  activeThreadId: string | null;
  activeThreadTitle: string | null;
  activeThreadCreatedAt: number;
  profiles: AgentProfileSummary[];
  profilesStatus: EndpointStatus;
  profilesNote: string | null;
  activeProfileId: string | null;
  activePlaybookId: string | null;
  tools: AgentToolInfo[];
  toolsScope: string;
  toolsStatus: EndpointStatus;
  toolsNote: string | null;
  sessions: AgentSessionSummary[];
  sessionsStatus: EndpointStatus;
  sessionsNote: string | null;
  cockpit: CockpitSnapshot | null;
  localAgentsStatus?: EndpointStatus;
  liveActivity: LiveActivityRow | null;
};
