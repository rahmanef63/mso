import { AcpError } from "./acp-errors";
import { ACP_MAX_LINE_BYTES, AcpLineReader } from "./acp-framing";
import { AcpProcess, type AcpProcessOptions } from "./acp-process";
import { AcpRpc, type AcpJson } from "./acp-rpc";

type TransportOptions = Pick<AcpProcessOptions, "command" | "args" | "cwd" | "env" | "onDiagnostic"> & {
  maxLineBytes?: number;
};

interface TransportHandlers {
  onAgentRequest(id: number | string, method: string, params: unknown): Promise<void>;
  onNotification(method: string, params: unknown): void;
  onStop(): void;
}

/** One process and its JSON-RPC stream. The first fatal error settles all pending requests. */
export class AcpTransport {
  private readonly process: AcpProcess;
  private readonly rpc: AcpRpc;
  private readonly reader: AcpLineReader;
  private readonly handlers: TransportHandlers;
  private stopped: AcpError | null = null;

  constructor(options: TransportOptions, handlers: TransportHandlers) {
    this.handlers = handlers;
    this.reader = new AcpLineReader(options.maxLineBytes ?? ACP_MAX_LINE_BYTES);
    this.rpc = new AcpRpc(message => this.write(message), error => this.stop(error),
      text => options.onDiagnostic?.(text));
    this.process = new AcpProcess({ command: options.command, args: options.args ?? [], cwd: options.cwd,
      env: options.env, onStdout: chunk => this.onChunk(chunk), onFailure: error => this.stop(error),
      onDiagnostic: options.onDiagnostic });
  }

  get pid(): number | undefined { return this.process.pid; }
  get isStopped(): boolean { return this.stopped !== null; }

  request<T>(method: string, params: unknown, timeoutMs: number): Promise<T> {
    if (this.stopped) return Promise.reject(this.stopped);
    return this.rpc.request<T>(method, params, timeoutMs);
  }

  write(message: unknown): void {
    if (this.stopped) throw this.stopped;
    this.process.write(message, error => this.stop(new AcpError(
      `acp_stdin_closed:${error instanceof Error ? error.message : "write failed"}`)));
  }
  stop(error: AcpError): AcpError {
    if (this.stopped) return this.stopped;
    this.stopped = error;
    this.handlers.onStop();
    this.rpc.rejectAll(error);
    this.process.kill();
    this.process.close();
    return error;
  }
  private onChunk(chunk: Buffer): void {
    // A stream listener must never throw; a failure stops the client, which rejects every
    // pending request with that same error. An unterminated or oversized line past the
    // cap kills the child; it is never truncated.
    if (!this.reader.push(chunk, line => { if (!this.stopped) this.onLine(line); })) this.stop(new AcpError("acp_line_too_large"));
  }
  private onLine(line: string): void {
    let message: AcpJson;
    try { message = JSON.parse(line) as AcpJson; }
    catch { this.stop(new AcpError("acp_protocol_invalid_json")); return; }
    // A non-object message is a protocol fault, not something to guess around.
    if (!message || typeof message !== "object" || Array.isArray(message)) return void this.stop(new AcpError("acp_protocol_invalid_message"));
    const id = message.id, method = message.method;
    if (typeof method === "string") {
      // JSON-RPC lets the agent pick string ids. Ignoring one would leave it waiting for
      // an answer until the turn times out. A write to a child that died meanwhile rejects.
      if (typeof id === "number" || typeof id === "string")
        void this.handlers.onAgentRequest(id, method, message.params).catch(error => this.stop(
          error instanceof AcpError ? error : new AcpError("acp_request_failed")));
      else if (id === undefined) this.handlers.onNotification(method, message.params);
      return;
    }
    if (typeof id === "number") this.rpc.handleResponse(id, message);
  }
}
