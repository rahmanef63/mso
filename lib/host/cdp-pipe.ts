import type { Readable, Writable } from "stream";

type CdpMessage = {
  id?: number;
  sessionId?: string;
  result?: unknown;
  error?: { message?: string };
  method?: string;
  params?: unknown;
};

/**
 * Chrome DevTools Protocol client over `--remote-debugging-pipe` (fd 3 write,
 * fd 4 read, NUL-byte delimited UTF-8 JSON frames). Keeps DevTools off TCP so
 * no local process can connect to an unauthenticated loopback debugging port.
 */
export class CdpPipeClient {
  private next = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private incoming: Buffer = Buffer.alloc(0);
  private closed = false;
  private input: Writable;
  private output: Readable;

  constructor(input: Writable, output: Readable) {
    this.input = input;
    this.output = output;
    this.output.on("data", (chunk: Buffer | string) => this.onChunk(chunk));
    this.output.on("close", () => this.failAll(new Error("CDP pipe closed")));
    this.output.on("error", (err: Error) => this.failAll(new Error(`CDP pipe error: ${err.message}`)));
    this.input.on("error", (err: Error) => this.failAll(new Error(`CDP pipe write error: ${err.message}`)));
  }

  private onChunk(chunk: Buffer | string): void {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    this.incoming = this.incoming.length === 0 ? buf : Buffer.concat([this.incoming, buf]);
    let nul = this.incoming.indexOf(0);
    while (nul !== -1) {
      const frame = this.incoming.subarray(0, nul).toString("utf8");
      this.incoming = nul + 1 >= this.incoming.length
        ? Buffer.alloc(0)
        : Buffer.from(this.incoming.subarray(nul + 1));
      if (frame) this.handleFrame(frame);
      nul = this.incoming.indexOf(0);
    }
  }

  private handleFrame(raw: string): void {
    let msg: CdpMessage;
    try {
      msg = JSON.parse(raw) as CdpMessage;
    } catch {
      return;
    }
    if (msg.id == null) return;
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message ?? "CDP error"));
    else p.resolve(msg.result);
  }

  private failAll(err: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const [, p] of this.pending) p.reject(err);
    this.pending.clear();
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    if (this.closed) return Promise.reject(new Error(`CDP pipe already closed: ${method}`));
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 12_000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v as T); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      try {
        this.input.write(`${JSON.stringify(payload)}\0`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  close(reason = "CDP pipe closed"): void {
    this.failAll(new Error(reason));
    try { this.input.end(); } catch { /* noop */ }
    try { this.output.destroy(); } catch { /* noop */ }
  }
}
