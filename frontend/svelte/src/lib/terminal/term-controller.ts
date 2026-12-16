import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { ApiError, closeTerminal, openTerminal, resizeTerminal, sendTerminalInput, terminalStreamUrl } from "./term-api.ts";

// PTY session client. It owns the HTTP session (open/stream/input/resize/close)
// and hands raw VT bytes to the emulator; it never interprets escape sequences,
// because only xterm's parser can run cursor addressing, alternate screen and
// the C1/SGR repertoire a real TUI needs.
export type TerminalStatus = "idle" | "connecting" | "connected" | "closed" | "error";
export type TerminalState = {
  status: TerminalStatus; sessionId: string | null;
  exitCode: number | null; error: string | null; errorStatus: number | null;
};
export type EventSourceLike = {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
};
export type EventSourceFactory = (url: string, init?: { withCredentials?: boolean }) => EventSourceLike;
export type TerminalControllerOptions = {
  fetcher?: typeof fetch; bridge?: ShellBridge; createEventSource?: EventSourceFactory;
  cols?: number; rows?: number;
  /** Receives every PTY chunk verbatim, in order. */
  onChunk?: (bytes: Uint8Array) => void;
};

const ES_CLOSED = 2;
const MIN_DIM = 2, MAX_DIM = 500;
const defaultEventSource: EventSourceFactory = (url, init) => new EventSource(url, init);

/** Raw VT bytes. Passing bytes (not a decoded string) keeps split UTF-8 alive. */
export function decodeBase64Bytes(raw: string): Uint8Array {
  const trimmed = raw.trim();
  if (!trimmed) return new Uint8Array(0);
  try {
    return Uint8Array.from(atob(trimmed), (ch) => ch.charCodeAt(0));
  } catch {
    return new Uint8Array(0);
  }
}

export function initialTerminalState(): TerminalState {
  return { status: "idle", sessionId: null, exitCode: null, error: null, errorStatus: null };
}

const validDim = (value: number) => Number.isInteger(value) && value >= MIN_DIM && value <= MAX_DIM;

export function createTerminalController(
  update: (state: TerminalState) => void,
  options: TerminalControllerOptions = {},
) {
  const fetcher = options.fetcher ?? fetch;
  const createEs = options.createEventSource ?? defaultEventSource;
  let cols = options.cols ?? 80, rows = options.rows ?? 24;
  let state: TerminalState = initialTerminalState();
  let gen = 0, disposed = false;
  let stream: EventSourceLike | null = null;
  // Keystroke batching: overlapping POSTs could reorder typing, so one request
  // owns the wire and everything typed meanwhile coalesces into the next.
  type Batch = { queue: string; pump?: Promise<void> };
  let batch: Batch = { queue: "" };

  const getBridge = () => options.bridge ?? detectShellBridge();
  const emit = (patch: Partial<TerminalState>) => { state = { ...state, ...patch }; if (!disposed) update(state); };
  const closeRemote = (id: string | null) =>
    id ? closeTerminal(id, undefined, fetcher, getBridge(), true).catch(() => {}) : Promise.resolve();

  function teardownLocal(): string | null {
    stream?.close();
    stream = null;
    batch = { queue: "" };
    const prevId = state.sessionId;
    state = { ...state, sessionId: null };
    return prevId;
  }

  function attachStream(es: EventSourceLike, run: number) {
    stream = es;
    let opened = false;
    es.onopen = () => {
      opened = true;
      if (!disposed && run === gen && stream === es) emit({ status: "connected", error: null, errorStatus: null });
    };
    es.addEventListener("data", (event) => {
      if (disposed || run !== gen || stream !== es) return;
      const bytes = decodeBase64Bytes(String(event.data ?? ""));
      if (bytes.length) options.onChunk?.(bytes);
      if (state.status === "connecting") emit({ status: "connected" });
    });
    es.addEventListener("exit", (event) => {
      es.close();
      if (disposed || run !== gen || stream !== es) return;
      stream = null;
      const code = Number.parseInt(String(event.data ?? ""), 10);
      emit({ status: "closed", sessionId: null, exitCode: Number.isNaN(code) ? null : code });
    });
    es.onerror = () => {
      if (disposed || run !== gen || stream !== es) return;
      if (!opened) {
        void closeRemote(teardownLocal());
        emit({ status: "error", error: "Terminal stream did not open. Reconnect to try again.", errorStatus: null });
        return;
      }
      // An opened stream can sit in CONNECTING while the browser retries it.
      if (es.readyState !== ES_CLOSED) { emit({ status: "connecting" }); return; }
      void closeRemote(teardownLocal());
      emit({ status: "error", error: "Terminal stream disconnected. Reconnect to start a new session.", errorStatus: null });
    };
  }

  async function connect(cwd?: string): Promise<void> {
    if (disposed) return;
    const run = ++gen;
    void closeRemote(teardownLocal());
    emit({ ...initialTerminalState(), status: "connecting" });
    const ctrl = new AbortController();
    try {
      const bridge = getBridge();
      const { id } = await openTerminal({ cols, rows, cwd }, ctrl.signal, fetcher, bridge);
      if (disposed || run !== gen) { void closeRemote(id); return; }
      emit({ status: "connecting", sessionId: id });
      attachStream(createEs(terminalStreamUrl(id, bridge), bridge.apiBaseOrigin ? { withCredentials: true } : undefined), run);
    } catch (error) {
      if (disposed || run !== gen || ctrl.signal.aborted) return;
      void closeRemote(teardownLocal());
      emit({
        status: "error", sessionId: null,
        error: error instanceof ApiError ? error.message : "Could not open terminal session. Check the backend and retry.",
        errorStatus: error instanceof ApiError ? error.status : null,
      });
    }
  }

  /** Raw PTY write: keystrokes, pastes and key-bar escape sequences. */
  function sendRaw(data: string): Promise<void> {
    if (disposed || !data || !state.sessionId || state.status !== "connected") return Promise.resolve();
    batch.queue += data;
    batch.pump ??= flushInput(batch, gen);
    return batch.pump;
  }

  async function flushInput(current: Batch, run: number): Promise<void> {
    try {
      while (current.queue && !disposed && run === gen) {
        const id = state.sessionId;
        if (!id || state.status !== "connected") break;
        const data = current.queue;
        current.queue = "";
        try {
          await sendTerminalInput(id, data, undefined, fetcher, getBridge());
        } catch (error) {
          current.queue = "";
          if (disposed || run !== gen) return;
          emit({
            error: error instanceof ApiError
              ? error.message
              : "Input delivery is uncertain. Reopen the terminal and check the command before typing again.",
            errorStatus: error instanceof ApiError ? error.status : null,
          });
          return;
        }
      }
    } finally {
      current.pump = undefined;
    }
  }

  return {
    connect,
    sendLine: (text: string) => sendRaw(`${text}\r`),
    sendRaw,
    /** Remember the grid so a later connect opens at the size the user sees. */
    setSize(nextCols: number, nextRows: number): void {
      if (!validDim(nextCols) || !validDim(nextRows)) return;
      cols = nextCols;
      rows = nextRows;
    },
    resize(nextCols: number, nextRows: number): Promise<void> {
      if (!validDim(nextCols) || !validDim(nextRows)) return Promise.resolve();
      cols = nextCols;
      rows = nextRows;
      if (disposed || !state.sessionId) return Promise.resolve();
      return resizeTerminal(state.sessionId, nextCols, nextRows, undefined, fetcher, getBridge()).catch(() => {});
    },
    async disconnect(): Promise<void> {
      if (disposed) return;
      gen++;
      const prevId = teardownLocal();
      emit({ ...initialTerminalState(), status: "closed" });
      await closeRemote(prevId);
    },
    dispose(): void { if (disposed) return; disposed = true; gen++; void closeRemote(teardownLocal()); },
  };
}
