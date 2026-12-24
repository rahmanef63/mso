<script lang="ts">
  import { fileDragPaths, fileDrop, shellWords } from "../shell/file-drag.ts";
  import "@xterm/xterm/css/xterm.css";
  import "./TerminalPane.css";
  // One PTY pane backed by a real xterm.js VT100 emulator: interactive TUIs
  // (vim, htop, tmux, agent CLIs) need cursor addressing, alternate screen and
  // raw escape handling that a span-based renderer cannot provide. Panes stay
  // mounted while hidden so switching tabs never kills a shell; the PTY opens
  // on first activation to save host slots.
  import { getContext, onMount } from "svelte";
  import { createTerminalController, initialTerminalState, type TerminalState } from "./term-controller";
  import { bufferText, searchLines, stepMatch, type LineMatch } from "./term-buffer";
  import { documentThemeMode, watchTheme, createXtermSession } from "./term-xterm";
  import type { XtermSession } from "./term-xterm";
  import { cursorKeySeq, interceptMods, pastePayload } from "./term-keybar";
  import { clampKeyboardInset, watchElementKeyboard } from "./term-keyboard";
  import type { ThemeMode } from "./term-theme";
  import { statusLabel, tabStatus, type TabStatus } from "./term-tabs";
  import TerminalToolbar from "./TerminalToolbar.svelte";
  import TerminalKeyBar from "./TerminalKeyBar.svelte";
  import TerminalSessionBar from "./TerminalSessionBar.svelte";

  let {
    tabId,
    tabGroup,
    initialCwd,
    initialCommand,
    autoConnect = true,
    active,
    onstatus,
    sessionTitle = "Terminal",
    tabCount = 1,
  }: {
    tabId: number;
    tabGroup?: string;
    initialCwd?: string;
    initialCommand?: string;
    autoConnect?: boolean;
    active: boolean;
    onstatus: (id: number, status: TabStatus) => void;
    sessionTitle?: string;
    tabCount?: number;
  } = $props();

  // The shell retains demo mode when navigation replaces the original query string.
  const offline = getContext<boolean>("mso-demo") === true;
  const MIN_FONT = 10;
  const MAX_FONT = 22;
  const COPY_FEEDBACK_MS = 1600;

  let view = $state<TerminalState>(initialTerminalState());
  let fontSize = $state(13);
  let query = $state("");
  let activeMatch = $state(-1);
  let clipboardNote = $state("");
  let feedbackTimer: ReturnType<typeof setTimeout>;
  let hasContent = $state(false);
  let ready = $state(false);
  let emulatorError = $state(false);
  let retryEmulator: (() => void) | undefined;
  let ctrlArmed = $state(false);
  let altArmed = $state(false);
  let keyboardHeld = $state(false);
  let keyboardInset = $state(0);
  let cols = $state(0);
  let rows = $state(0);
  let hostEl = $state<HTMLDivElement | undefined>(undefined);
  let paneEl = $state<HTMLDivElement | undefined>(undefined);
  // $state.raw: the emulator is a live object, not reactive data to proxy.
  let term = $state.raw<XtermSession | undefined>(undefined);
  let matches = $state.raw<LineMatch[]>([]);

  let controller: ReturnType<typeof createTerminalController> | undefined;
  let started = false;
  let presetSent = false;
  let pendingChunks: Uint8Array[] = [];

  let status = $derived(tabStatus(view.status));
  let canType = $derived(view.status === "connected");
  let keyboardOpen = $derived(keyboardHeld || keyboardInset > 0);
  let statusText = $derived.by(() => {
    if (view.status === "closed" && view.exitCode !== null) return `Closed (${view.exitCode})`;
    return statusLabel(status);
  });

  function send(data: string) {
    if (!controller) return;
    void controller.sendRaw(data);
  }

  function writeChunk(bytes: Uint8Array) {
    if (!bytes.length) return;
    if (!term) {
      // Output can beat the emulator import; buffer instead of dropping bytes.
      pendingChunks.push(bytes);
      return;
    }
    term.write(bytes);
    hasContent = true;
  }

  function onSearch(next: string) {
    query = next;
    if (!term || !next.trim()) {
      matches = [];
      activeMatch = -1;
      return;
    }
    matches = searchLines(term.lines(), next);
    activeMatch = matches.length ? 0 : -1;
    focusMatch();
  }

  function focusMatch() {
    if (!term || activeMatch < 0) return;
    const match = matches[activeMatch];
    if (!match) return;
    term.scrollToLine(match.line);
    term.select(match.line, match.start, match.length);
  }

  function setMatch(delta: -1 | 1) {
    activeMatch = stepMatch(activeMatch, matches.length, delta);
    focusMatch();
  }

  function setFont(delta: -1 | 1) {
    fontSize = Math.min(MAX_FONT, Math.max(MIN_FONT, fontSize + delta));
  }

  async function copyScrollback() {
    if (!term) return;
    const text = bufferText(term.lines());
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      clipboardNote = "Output copied";
    } catch {
      clipboardNote = "Clipboard access denied";
    }
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => clipboardNote = "", COPY_FEEDBACK_MS);
  }

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) term?.paste(pastePayload(text));
    } catch {
      clipboardNote = "Allow clipboard access to paste.";
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => clipboardNote = "", COPY_FEEDBACK_MS);
    }
    refocus();
  }

  function insertSnippet(text: string) {
    if (canType) send(text);
    refocus();
  }

  function refocus() {
    term?.focus();
  }

  function toggleKeyboard() {
    if (keyboardOpen) {
      keyboardHeld = false;
      term?.blur();
      return;
    }
    keyboardHeld = true;
    term?.focus();
  }

  function applyTheme(mode: ThemeMode) {
    term?.applyTheme(mode);
  }

  /** Keep the PTY grid in sync with the emulator after a container resize. */
  function syncGrid() {
    if (!term || !active || !hostEl?.clientWidth || !hostEl.clientHeight) return;
    const next = term.fit();
    if (next.cols < 2 || next.rows < 2 || (next.cols === cols && next.rows === rows)) return;
    // Remember the grid even before a session exists, so the PTY opens correct.
    cols = next.cols;
    rows = next.rows;
    void controller?.resize(next.cols, next.rows);
  }

  $effect(() => {
    if (active && ready) {
      queueMicrotask(syncGrid);
      if (!paneEl?.closest(".terminal-shell")?.querySelector(".tabstrip :focus")) term?.focus();
    }
  });

  $effect(() => {
    onstatus(tabId, status);
  });

  // Font size and theme are live: xterm re-measures on the options change.
  $effect(() => {
    const size = fontSize;
    if (!term) return;
    term.setFontSize(size);
    queueMicrotask(syncGrid);
  });

  // Preset command (for example an agent CLI) runs once, after the shell is live.
  $effect(() => {
    if (presetSent || !initialCommand || view.status !== "connected") return;
    presetSent = true;
    void controller?.sendLine(initialCommand);
  });

  onMount(() => {
    let disposed = false;
    const ro = new ResizeObserver(() => syncGrid());
    const stopTheme = watchTheme(applyTheme);

    async function initialize() {
      if (!hostEl || disposed) return;
      emulatorError = false;
      const session = await createXtermSession(hostEl, { fontSize, mode: documentThemeMode() });
      if (disposed) {
        session.dispose();
        return;
      }
      term = session;
      ready = true;
      session.onData((data) => {
        const out = interceptMods(data, ctrlArmed, altArmed);
        if (out.consumed) {
          ctrlArmed = false;
          altArmed = false;
        }
        send(out.data);
      });
      session.onBinary((data) => send(data));
      for (const chunk of pendingChunks) session.write(chunk);
      if (pendingChunks.length) hasContent = true;
      pendingChunks = [];
      ro.observe(hostEl);
      syncGrid();
    }
    retryEmulator = () => {
      void initialize().catch(() => {
        if (!disposed) emulatorError = true;
      });
    };
    retryEmulator();

    if (offline) {
      writeChunk(new TextEncoder().encode([
        "demo@localhost:~$ ls",
        "docs  notes  projects  README.md",
        "",
        "demo@localhost:~$ ls projects",
        "mso-status.md",
      ].join("\r\n")));
    } else controller = createTerminalController(
      (next) => { view = next; },
      { onChunk: writeChunk },
    );

    return () => {
      disposed = true;
      clearTimeout(feedbackTimer);
      ro.disconnect();
      stopTheme();
      controller?.dispose();
      term?.dispose();
      term = undefined;
    };
  });

  $effect(() => {
    const pane = paneEl;
    if (!active || !pane) {
      keyboardHeld = false;
      keyboardInset = 0;
      return;
    }
    return watchElementKeyboard(pane, (px) => {
      keyboardInset = clampKeyboardInset(px, pane.getBoundingClientRect().height);
    });
  });

  // Lazy start: a tab that is created but never opened does not consume a PTY.
  $effect(() => {
    if (!offline && active && !started && autoConnect && ready) {
      started = true;
      void controller?.connect(initialCwd);
    }
  });
</script>

<div
  class="pane terminal-pane"
  use:fileDrop={{ anywhere: true, accepts: () => canType, onFiles: (drag) => { term?.paste(shellWords(fileDragPaths(drag))); refocus(); } }}
  role={tabGroup ? "tabpanel" : "group"}
  id={tabGroup ? tabGroup + "-pane-" + tabId : undefined}
  aria-label={sessionTitle}
  class:hidden={!active}
  aria-hidden={!active}
  data-keyboard={keyboardOpen ? "open" : "closed"}
  style:padding-bottom={keyboardInset ? `${keyboardInset}px` : undefined}
  bind:this={paneEl}
>
  {#if view.error}
    <div class="feedback error" role="alert">
      <p>{view.error}</p>
      {#if view.errorStatus === 403}
        <p class="hint">Terminal access requires an Owner session. Switch or approve an Owner device in Devices to use the host shell.</p>
      {/if}
    </div>
  {/if}

  <div class="stage">
    {#if emulatorError}
      <div class="emulator-error" role="alert">
        <p>Terminal could not load. Check your connection and retry.</p>
        <button type="button" onclick={() => retryEmulator?.()}>Retry terminal</button>
      </div>
    {/if}
    <div class="xterm-host" hidden={emulatorError} bind:this={hostEl} style:font-size={`${fontSize}px`}></div>
  </div>

  <div class="dock">
    {#if offline}
      <span class="hint">Read-only demo</span>
    {:else}
      <TerminalSessionBar title={sessionTitle} count={tabCount} {keyboardOpen} onkeyboard={toggleKeyboard} />
      {#if view.status !== "connected" && view.status !== "connecting"}
        <button type="button" class="reconnect" onclick={() => void controller?.connect(initialCwd)}>Reconnect</button>
      {/if}
    {/if}
    <span class="sr-only" role="status">{offline ? "Demo" : statusText}{cols > 0 ? `, ${cols} by ${rows}` : ""}</span>
    {#if clipboardNote}<span class="clipboard-note" role="status">{clipboardNote}</span>{/if}
    <TerminalToolbar
      matchCount={matches.length}
      {activeMatch}
      canClear={hasContent}
      canCopy={hasContent}
      {canType}
      {fontSize}
      onsearch={onSearch}
      onstep={setMatch}
      onclear={() => { term?.clear(); hasContent = false; refocus(); }}
      oncopy={() => void copyScrollback()}
      onfontstep={setFont}
      onsnippet={insertSnippet}
      connected={view.status === "connected" || view.status === "connecting"}
      ondisconnect={() => void controller?.disconnect()}
    />
  </div>

  <TerminalKeyBar
    disabled={!canType}
    canPaste={canType}
    open={keyboardOpen}
    bind:ctrl={ctrlArmed}
    bind:alt={altArmed}
    onpress={(seq) => { send(cursorKeySeq(seq, term?.appCursorKeys() ?? false)); refocus(); }}
    onpaste={() => void pasteFromClipboard()}
  />
</div>
