<script lang="ts">
  let {
    pathInput,
    loading,
    ready,
    explorerOpen,
    wordWrap,
    barMode,
    isMarkdown,
    showPreview,
    terminalOpen,
    onPathInput,
    onOpenSubmit,
    onToggleExplorer,
    onToggleWrap,
    onDecreaseFont,
    onIncreaseFont,
    onToggleFind,
    onToggleGoto,
    onTogglePreview,
    onToggleTerminal,
  }: {
    pathInput: string;
    loading: boolean;
    ready: boolean;
    explorerOpen: boolean;
    wordWrap: boolean;
    barMode: "find" | "goto" | null;
    isMarkdown: boolean;
    showPreview: boolean;
    terminalOpen: boolean;
    onPathInput: (value: string) => void;
    onOpenSubmit: () => void;
    onToggleExplorer: () => void;
    onToggleWrap: () => void;
    onDecreaseFont: () => void;
    onIncreaseFont: () => void;
    onToggleFind: () => void;
    onToggleGoto: () => void;
    onTogglePreview: () => void;
    onToggleTerminal: () => void;
  } = $props();

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    onOpenSubmit();
  }
</script>

<header class="ide-toolbar">
  <div class="toolbar-brand">
    <button type="button" class="tb-btn" aria-pressed={explorerOpen} onclick={onToggleExplorer}>
      Explorer
    </button>
    <h2 id="editor-title" class="sr-only">Code Editor</h2>
  </div>

  <form class="path-form" onsubmit={handleSubmit} novalidate>
    <label class="sr-only" for="editor-path-input">File path</label>
    <input
      id="editor-path-input"
      type="text"
      value={pathInput}
      placeholder="~/path/to/file.ts"
      disabled={loading}
      autocomplete="off"
      spellcheck={false}
      oninput={(e) => onPathInput((e.currentTarget as HTMLInputElement).value)}
    />
    <button type="submit" class="primary tb-btn" disabled={loading}>Open</button>
  </form>

  <div class="toolbar-tools" role="toolbar" aria-label="Editor actions">
    {#if ready}
    <button type="button" class="tb-btn" class:active={wordWrap} aria-pressed={wordWrap} onclick={onToggleWrap}>Wrap</button>
    <button type="button" class="tb-btn" aria-label="Decrease font size" onclick={onDecreaseFont}>A-</button>
    <button type="button" class="tb-btn" aria-label="Increase font size" onclick={onIncreaseFont}>A+</button>
    <button type="button" class="tb-btn" class:active={barMode === "find"} onclick={onToggleFind}>Find</button>
    <button type="button" class="tb-btn" class:active={barMode === "goto"} onclick={onToggleGoto}>Go to line</button>
    {/if}
    <button type="button" class="tb-btn" class:active={terminalOpen} aria-pressed={terminalOpen} onclick={onToggleTerminal}>Terminal</button>
    {#if isMarkdown}
      <button type="button" class="tb-btn" class:active={showPreview} aria-pressed={showPreview} onclick={onTogglePreview}>Preview</button>
    {/if}
  </div>
</header>

<style>
  .ide-toolbar {
    display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;
    padding: 0.45rem 0.6rem; border-bottom: 1px solid var(--border); background: var(--panel);
  }
  .toolbar-brand { display: inline-flex; align-items: center; gap: 0.45rem; }
  .toolbar-brand button[aria-pressed="true"] { box-shadow: inset 0 0 0 1px var(--accent); }
  .path-form { display: flex; align-items: center; gap: 0.35rem; flex: 1 1 12rem; min-width: 0; }
  .path-form input {
    flex: 1 1 8rem; min-width: 0; min-height: 1.95rem; padding: 0.2rem 0.45rem;
    font-family: var(--font-mono); font-size: 0.8rem;
  }
  .toolbar-tools { display: flex; align-items: center; gap: 0.25rem; flex-wrap: wrap; }
  .tb-btn { min-height: 1.95rem; padding: 0.2rem 0.5rem; font-size: 0.76rem; border-radius: 0.375rem; }
  .tb-btn.active { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }
  @container feature (max-width: 40rem) {
    .tb-btn { padding: 0 0.5rem; min-width: var(--ui-control-height); }
    .ide-toolbar :is(.tb-btn, .path-form input) { min-height: var(--ui-control-height); }
    .toolbar-tools:not(:has(.tb-btn:only-child)) { width: 100%; }
    .ide-toolbar .path-form { flex-basis: 9rem; }
    .toolbar-tools .tb-btn { flex: 1; }
    .toolbar-tools .tb-btn:only-child { flex: none; }
  }
</style>
