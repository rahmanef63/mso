// Browser-only xterm glue. Every DOM touch happens inside these functions (never
// at module scope), and `@xterm/xterm` itself is dynamic-imported, so SSR and
// `node --experimental-strip-types --test` can import this module safely.
import { resolveThemeMode, themeFor, type ThemeMode } from "./term-theme.ts";

export type XtermSession = {
  write(bytes: Uint8Array): void;
  writeText(text: string): void;
  /** Measure the host and resize the emulator to the largest whole grid. */
  fit(): { cols: number; rows: number };
  cols(): number;
  rows(): number;
  setFontSize(px: number): void;
  applyTheme(mode: ThemeMode): void;
  focus(): void;
  blur(): void;
  clear(): void;
  /** Pastes through xterm, which brackets the text when the running program asked for that. */
  paste(text: string): void;
  /** True while a full-screen program such as vim or less expects application cursor keys. */
  appCursorKeys(): boolean;
  lines(): string[];
  scrollToLine(line: number): void;
  select(line: number, start: number, length: number): void;
  onData(listener: (data: string) => void): void;
  onBinary(listener: (data: string) => void): void;
  onTitle(listener: (title: string) => void): void;
  dispose(): void;
};

export type XtermSessionOptions = {
  fontSize: number;
  mode: ThemeMode;
};

export const SCROLLBACK = 5000;

/** Monospace stack from the app tokens, with a portable fallback. */
function monoStack(): string {
  const declared = getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim();
  return declared || 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
}

export function prefersDark(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
}

export function documentThemeMode(): ThemeMode {
  if (typeof document === "undefined") return "light";
  return resolveThemeMode(document.documentElement.dataset.theme, prefersDark());
}

/** Notifies on OS scheme flips and on explicit `[data-theme]` changes. */
export function watchTheme(onChange: (mode: ThemeMode) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
  const emit = () => onChange(documentThemeMode());
  media?.addEventListener("change", emit);
  const observer = typeof MutationObserver === "function" ? new MutationObserver(emit) : null;
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
  return () => {
    media?.removeEventListener("change", emit);
    observer?.disconnect();
  };
}

function helperArea(host: HTMLElement): HTMLTextAreaElement | null {
  const area = host.querySelector("textarea");
  return area instanceof HTMLTextAreaElement ? area : null;
}

/** Focus the emulator textarea without scrolling the page under the keyboard. */
function focusHelper(host: HTMLElement, term: { focus(): void; blur(): void }, open: boolean): void {
  const area = helperArea(host);
  if (open) {
    if (area) area.focus({ preventScroll: true });
    else term.focus();
    return;
  }
  if (area) area.blur();
  else term.blur();
}

export async function createXtermSession(host: HTMLElement, opts: XtermSessionOptions): Promise<XtermSession> {
  const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
  const term = new Terminal({
    cursorBlink: true,
    cursorStyle: "bar",
    fontFamily: monoStack(),
    fontSize: opts.fontSize,
    lineHeight: 1.2,
    letterSpacing: 0,
    scrollback: SCROLLBACK,
    convertEol: false,
    macOptionIsMeta: true,
    rightClickSelectsWord: true,
    theme: themeFor(opts.mode),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);

  const measure = (): { cols: number; rows: number } => {
    // A hidden tab has no box; keep the current grid instead of collapsing to 2x2.
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { cols: term.cols, rows: term.rows };
    fit.fit();
    return { cols: term.cols, rows: term.rows };
  };
  measure();

  const lines = (): string[] => {
    const active = term.buffer.active;
    const out: string[] = [];
    for (let at = 0; at < active.length; at += 1) out.push(active.getLine(at)?.translateToString(true) ?? "");
    return out;
  };

  return {
    write: (bytes) => term.write(bytes),
    writeText: (text) => term.write(text),
    fit: measure,
    cols: () => term.cols,
    rows: () => term.rows,
    setFontSize: (px) => { term.options.fontSize = px; },
    applyTheme: (mode) => { term.options.theme = themeFor(mode); },
    focus: () => focusHelper(host, term, true),
    blur: () => focusHelper(host, term, false),
    clear: () => term.clear(),
    paste: (text) => term.paste(text),
    appCursorKeys: () => term.modes.applicationCursorKeysMode,
    lines,
    scrollToLine: (line) => {
      const active = term.buffer.active;
      const visible = term.rows;
      if (line < active.viewportY || line >= active.viewportY + visible) {
        term.scrollToLine(Math.max(0, line - Math.floor(visible / 2)));
      }
    },
    // `line` is an absolute buffer row (same space `lines()` returns); xterm's
    // select() also wants buffer coordinates, so the viewport offset must not
    // be subtracted here.
    select: (line, start, length) => term.select(start, line, length),
    onData: (listener) => void term.onData(listener),
    onBinary: (listener) => void term.onBinary(listener),
    onTitle: (listener) => void term.onTitleChange(listener),
    dispose: () => term.dispose(),
  };
}
