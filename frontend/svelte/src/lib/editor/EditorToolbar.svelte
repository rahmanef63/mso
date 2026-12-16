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
    <button type="button" class="tb-btn" title="Explorer" aria-label="Explorer" aria-expanded={explorerOpen} onclick={onToggleExplorer}>
      <svg width="18" height="18" aria-hidden="true"><use href="#g-folder" /></svg>
      <span>Explorer</span>
    </button>
  </div>

  <form class="path-form" onsubmit={handleSubmit} novalidate>
    <input
      aria-label="File path"
      type="text"
      value={pathInput}
      placeholder="File path"
      disabled={loading}
      autocomplete="off"
      spellcheck={false}
      oninput={(e) => onPathInput((e.currentTarget as HTMLInputElement).value)}
    />
    <button type="submit" class="tb-btn" class:primary={!!pathInput.trim()} disabled={loading || !pathInput.trim()}>Open</button>
  </form>

  <div class="toolbar-tools" role="group" aria-label="Editor actions">
    {#if ready}
    <button type="button" class="tb-btn" class:active={wordWrap} aria-pressed={wordWrap} onclick={onToggleWrap}>Wrap</button>
    <button type="button" class="tb-btn" aria-label="Decrease font size" onclick={onDecreaseFont}>A-</button>
    <button type="button" class="tb-btn" aria-label="Increase font size" onclick={onIncreaseFont}>A+</button>
    <button type="button" class="tb-btn" class:active={barMode === "find"} aria-expanded={barMode === "find"} onclick={onToggleFind}>Find</button>
    {/if}
    <button type="button" class="tb-btn" class:active={terminalOpen} aria-expanded={terminalOpen} title="Terminal" aria-label="Terminal" onclick={onToggleTerminal}>
      <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">
        <rect x="1" y="3" width="18" height="14" rx="2"/><path d="m5 7 3 3-3 3m5 0h5"/>
      </svg>
      <span>Terminal</span>
    </button>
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
  .toolbar-brand button[aria-expanded="true"], .toolbar-tools button.active { background: var(--fill2); color: var(--text); box-shadow: inset 0 -2px var(--feature-action); }
  .path-form { display: flex; align-items: center; gap: 0.35rem; flex: 1 1 12rem; min-width: 0; }
  .path-form input {
    flex: 1 1 8rem; min-width: 0; min-height: 1.95rem; padding: 0.2rem 0.45rem;
    font-family: var(--font-mono); font-size: 0.8rem;
  }
  .toolbar-tools { display: flex; align-items: center; gap: 0.25rem; flex-wrap: wrap; }
  .tb-btn { display: inline-flex; align-items: center; justify-content: center; gap: 0.35rem; padding: 0.2rem 0.5rem; font-size: var(--feature-command-type); }
  .tb-btn:not(.primary) { background: transparent; }
  .tb-btn:not(.primary, :disabled):hover { background: var(--fill); }
  @container feature (max-width: 40rem) {
    .tb-btn { padding: 0 0.5rem; min-width: var(--ui-control-height); }
    .ide-toolbar :is(.tb-btn, .path-form input) { min-height: var(--ui-control-height); }
    .toolbar-tools:not(:has(.tb-btn:only-child)) { width: 100%; }
    .ide-toolbar .path-form { flex-basis: 8rem; }
    .tb-btn span { display: none; }
    .path-form input { font-size: max(1rem, 1em); }
    .toolbar-tools .tb-btn { flex: 1; }
    .toolbar-tools .tb-btn:only-child { flex: none; }
  }
</style>
