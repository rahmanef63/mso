import { acpModelMenu, type AcpModelMenu } from "./acp-models";
import { AcpError } from "./acp-errors";
import type { AcpPermissionPolicy } from "./acp-permission";
import { parsePermissionRequest, permissionOutcome } from "./acp-permission";
import type { AcpJson } from "./acp-rpc";
import { AcpTransport } from "./acp-transport";

// The client owns negotiated capabilities, session state and per-turn permission decisions.
export { AcpError } from "./acp-errors";
export { ACP_MAX_LINE_BYTES } from "./acp-framing";
export { permissionOutcome } from "./acp-permission";
export type { AcpPermissionOption, AcpPermissionPolicy, AcpPermissionRequest } from "./acp-permission";

export const ACP_CONTROL_TIMEOUT_MS = 20_000;
// A prompt turn is the agent's whole model + tool loop and legitimately runs for
// minutes; this is ACP's OWN bound. `mso-readonly` keeps its separate 60s bound and
// neither bound is derived from the other.
export const ACP_PROMPT_TIMEOUT_MS = 15 * 60_000;

export interface AcpAgentCapabilities { loadSession?: boolean }
export interface AcpInitializeResult {
  protocolVersion: number; agentCapabilities?: AcpAgentCapabilities; agentInfo?: { name?: string; version?: string };
  authMethods?: Array<{ id: string; name?: string; type?: string }>;
}
/** One parsed `session/update`. Unknown kinds stay labelled; nothing throws. */
export type AcpSessionUpdate =
  | { kind: "agent_message" | "agent_thought" | "user_message"; text: string }
  | { kind: "tool_call"; toolCallId: string; name: string; status: string }
  | { kind: "tool_call_update"; toolCallId: string; name?: string; status?: string }
  | { kind: "plan" } | { kind: "other"; sessionUpdate: string };
export interface AcpClientOptions {
  command: string; args?: readonly string[]; cwd?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal;
  permissionPolicy?: AcpPermissionPolicy; onUpdate?: (update: AcpSessionUpdate) => void;
  onDiagnostic?: (text: string) => void; controlTimeoutMs?: number; promptTimeoutMs?: number; maxLineBytes?: number;
}
export class AcpClient {
  private readonly transport: AcpTransport;
  private readonly controlMs: number; private readonly promptMs: number;
  private capabilities: AcpAgentCapabilities = {};
  /** `session/update` sink. A caller may swap it per turn; it is never shared. */
  onUpdate: (update: AcpSessionUpdate) => void;
  /** Current permission gate. Null or absent means DENY every request. */
  permissionPolicy: AcpPermissionPolicy | null;

  private readonly menus = new Map<string, AcpModelMenu>();
  private readonly changing = new Set<string>();
  private activeTurn: { sessionId: string } | null = null;
  private loadingSession: string | null = null;

  sessionModels(sessionId: string): AcpModelMenu {
    return structuredClone(this.menus.get(sessionId) ?? acpModelMenu(null));
  }

  /** An explicit choice in an already authorized session. Never infer a model from a provider's name. */
  async setSessionModel(sessionId: string, id: string): Promise<AcpModelMenu> {
    const prior = this.menus.get(sessionId);
    if (!prior?.configId || !prior.models.some(row => row.id === id)) throw new AcpError("acp_model_unavailable", 409);
    if (this.activeTurn || this.loadingSession || this.changing.has(sessionId)) throw new AcpError("acp_session_busy", 409);
    this.changing.add(sessionId);
    try {
      const result = await this.request<{ configOptions?: unknown }>("session/set_config_option",
        { sessionId, configId: prior.configId, value: id });
      // A concurrent authoritative notification takes precedence over an older in-flight request.
      if (this.menus.get(sessionId) !== prior) return this.sessionModels(sessionId);
      if (!Array.isArray(result?.configOptions)) throw new AcpError("acp_config_reply_invalid");
      this.menus.set(sessionId, acpModelMenu(result));
      return this.sessionModels(sessionId);
    } finally { this.changing.delete(sessionId); }
  }

  constructor(options: AcpClientOptions) {
    this.controlMs = options.controlTimeoutMs ?? ACP_CONTROL_TIMEOUT_MS;
    this.promptMs = options.promptTimeoutMs ?? ACP_PROMPT_TIMEOUT_MS;
    this.onUpdate = options.onUpdate ?? (() => undefined);
    this.permissionPolicy = options.permissionPolicy ?? null;
    this.transport = new AcpTransport(options, {
      onAgentRequest: (id, method, params) => this.onAgentRequest(id, method, params),
      onNotification: (method, params) => this.onNotification(method, params),
      onStop: () => {
        this.activeTurn = null;
        this.menus.clear();
      },
    });
    options.signal?.addEventListener("abort", () => this.abort(options.signal?.reason), { once: true });
    if (options.signal?.aborted) this.abort(options.signal.reason);
  }

  /** Direct child pid; diagnostics and group-kill proof only. */
  get pid(): number | undefined { return this.transport.pid; }
  async initialize(clientInfo = { name: "mso", version: "1" }): Promise<AcpInitializeResult> {
    const result = await this.request<AcpInitializeResult>("initialize", { protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, auth: { terminal: false } }, clientInfo });
    if (result?.protocolVersion !== 1) throw this.transport.stop(new AcpError("acp_protocol_version_unsupported"));
    this.capabilities = result.agentCapabilities ?? {};
    return result;
  }
  async authenticate(methodId: string): Promise<void> { await this.request("authenticate", { methodId }); }
  async newSession(input: { cwd: string; mcpServers?: unknown[]; additionalDirectories?: string[] }): Promise<string> {
    const result = await this.request<{ sessionId?: unknown }>("session/new", { cwd: input.cwd,
      mcpServers: input.mcpServers ?? [], ...(input.additionalDirectories?.length ? { additionalDirectories: input.additionalDirectories } : {}) });
    if (typeof result?.sessionId !== "string" || !result.sessionId) throw new AcpError("acp_session_id_missing");
    this.menus.set(result.sessionId, acpModelMenu(result));
    return result.sessionId;
  }
  /** Only legal when the agent advertised `loadSession` in `initialize`. */
  async loadSession(input: { sessionId: string; cwd: string; mcpServers?: unknown[] }): Promise<void> {
    if (this.capabilities.loadSession !== true) throw new AcpError("acp_session_load_unsupported", 409);
    if (this.activeTurn || this.loadingSession || this.changing.size) throw new AcpError("acp_session_busy", 409);
    this.loadingSession = input.sessionId;
    try {
      const result = await this.request("session/load", { sessionId: input.sessionId, cwd: input.cwd, mcpServers: input.mcpServers ?? [] });
      this.menus.set(input.sessionId, acpModelMenu(result));
    } finally { this.loadingSession = null; }
  }
  async prompt(sessionId: string, text: string): Promise<string> {
    if (this.activeTurn || this.loadingSession || this.changing.size) throw new AcpError("acp_session_busy", 409);
    this.activeTurn = { sessionId };
    try {
      const result = await this.request<{ stopReason?: unknown }>("session/prompt", { sessionId, prompt: [{ type: "text", text }] }, this.promptMs);
      return typeof result?.stopReason === "string" ? result.stopReason : "unknown";
    } finally { this.activeTurn = null; }
  }
  /** Fire-and-forget client notification (`session/cancel`). Best effort. */
  notify(method: string, params: unknown): void {
    try { this.transport.write({ jsonrpc: "2.0", method, params }); } catch { /* child already gone */ }
  }
  request<T = unknown>(method: string, params: unknown, timeoutMs = this.controlMs): Promise<T> {
    return this.transport.request<T>(method, params, timeoutMs);
  }
  /** Idempotent: kills the whole group and rejects every pending request. */
  abort(reason?: unknown): void {
    const detail = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "aborted";
    this.transport.stop(reason instanceof AcpError ? reason : new AcpError(`acp_aborted:${detail}`, 499));
  }
  dispose(): void { this.transport.stop(new AcpError("acp_client_disposed", 499)); }

  private onNotification(method: string, params: unknown): void {
    if (method !== "session/update") return; // `$/` notifications may be ignored
    const { sessionId, update: raw } = (params ?? {}) as { sessionId?: unknown; update?: AcpJson };
    if (typeof sessionId !== "string") return;
    if (raw?.sessionUpdate === "config_option_update") {
      if (this.menus.has(sessionId)) this.menus.set(sessionId, acpModelMenu({ configOptions: raw.configOptions }));
      return;
    }
    if (sessionId !== this.activeTurn?.sessionId && sessionId !== this.loadingSession) return;
    const update = parseSessionUpdate(raw);
    if (update) this.onUpdate(update);
  }
  private async onAgentRequest(id: number | string, method: string, params: unknown): Promise<void> {
    if (method !== "session/request_permission") {
      // Never answer an unknown client method with an implicit success.
      this.transport.write({ jsonrpc: "2.0", id, error: { code: -32601, message: `unsupported client method ${method}` } });
      return;
    }
    const request = parsePermissionRequest(params);
    if (!request) { this.transport.write({ jsonrpc: "2.0", id, error: { code: -32602, message: "invalid permission request" } }); return; }
    const turn = this.activeTurn;
    const cancel = () => this.transport.write({ jsonrpc: "2.0", id, result: { outcome: { outcome: "cancelled" } } });
    if (!turn || request.sessionId !== turn.sessionId) return cancel();
    let allow = false; // no policy at all means DENY: never an implicit allow
    if (this.permissionPolicy) {
      try { allow = (await this.permissionPolicy(request)) === true; } catch { allow = false; }
    }
    if (this.transport.isStopped) return;
    if (turn !== this.activeTurn) return cancel();
    const outcome = permissionOutcome(request.options, allow);
    if (outcome) { this.transport.write({ jsonrpc: "2.0", id, result: { outcome } }); return; }
    // No offered option can express the answer (an allow-only menu, or a widening-only
    // grant). Denial stays explicit — cancel the turn instead of leaving the agent free
    // to proceed, and never answer with an "always" option.
    this.transport.write({ jsonrpc: "2.0", id, result: { outcome: { outcome: "cancelled" } } });
    this.notify("session/cancel", { sessionId: request.sessionId });
  }
}

function textOf(content: unknown): string {
  const block = content as { type?: unknown; text?: unknown } | undefined;
  return block?.type === "text" && typeof block.text === "string" ? block.text : "";
}
/** Unknown `sessionUpdate` kinds are preserved as `other`, never thrown. */
export function parseSessionUpdate(raw: unknown): AcpSessionUpdate | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const update = raw as AcpJson, kind = update.sessionUpdate, toolCallId = update.toolCallId;
  if (kind === "agent_message_chunk") return { kind: "agent_message", text: textOf(update.content) };
  if (kind === "agent_thought_chunk") return { kind: "agent_thought", text: textOf(update.content) };
  if (kind === "user_message_chunk") return { kind: "user_message", text: textOf(update.content) };
  if (kind === "plan") return { kind: "plan" };
  if (kind === "tool_call" || kind === "tool_call_update") {
    if (typeof toolCallId !== "string") return null;
    const name = typeof update.name === "string" ? update.name : typeof update.title === "string" ? update.title : undefined;
    const status = typeof update.status === "string" ? update.status : kind === "tool_call" ? "pending" : undefined;
    return kind === "tool_call"
      ? { kind, toolCallId, name: name ?? toolCallId, status: status ?? "pending" }
      : { kind, toolCallId, ...(name ? { name } : {}), ...(status ? { status } : {}) };
  }
  return { kind: "other", sessionUpdate: typeof kind === "string" ? kind : "unknown" };
}
