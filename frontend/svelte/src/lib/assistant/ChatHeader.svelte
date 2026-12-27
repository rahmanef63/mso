<script lang="ts">
  import UtilityIcon from "../shell/UtilityIcon.svelte";
  let { title, showThreads, showInspector, onHistory, onNew, onTools, onRefresh, busy }: {
    title: string | null;
    showThreads: boolean;
    showInspector: boolean;
    onHistory: () => void;
    onNew: () => void;
    onTools: () => void;
    onRefresh: () => void;
    busy: boolean;
  } = $props();
</script>

<header class="chat-header" aria-label="Conversation header">
  <div>
    {#if !showThreads}
      <button type="button" class="show-chats" aria-label="Open chats" title="Open chats" onclick={onHistory}>
        <svg width="19" height="19" aria-hidden="true"><use href="#g-list" /></svg>
      </button>
      <button type="button" aria-label="New chat" title="New chat" onclick={onNew}>
        <svg width="19" height="19" aria-hidden="true"><use href="#g-compose" /></svg>
      </button>
    {/if}
  </div>
  <strong tabindex="-1" title={title || "New chat"}><span>{title || "New chat"}</span></strong>
  <div>
    <button type="button" aria-label="Refresh workspace" title="Refresh workspace" disabled={busy} onclick={onRefresh}>
      <UtilityIcon name="refresh"/>
    </button>
    <button type="button" class="tools-toggle" aria-expanded={showInspector}
      aria-label="Inspector, profiles and tools" title="Inspector, profiles and tools" onclick={onTools}>
      <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" aria-hidden="true">
        <path d="M3 6h3m4 0h11M3 12h10m4 0h4M3 18h4m4 0h10"/>
        <circle cx="8" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>
      </svg>
    </button>
  </div>
</header>

<style>
  header { display: grid; grid-template-columns: 1fr minmax(0, auto) 1fr; align-items: center;
    width: 100%; padding: 0.45rem 0.75rem; gap: 0.25rem; }
  strong { min-width: 0; display: flex; align-items: center; flex-direction: column; justify-content: center;
    font-size: 0.9375rem; gap: 0.25rem; }
  strong span { max-width: min(42cqi, 26rem); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  div { display: flex; }
  div:last-child { justify-content: end; }
  button { display: grid; place-items: center; flex: none; padding: 0;
    width: var(--ui-control-height); border-radius: 50%; background: transparent; color: var(--muted); }
  button:is(:hover, [aria-expanded="true"]) { background: var(--fill); color: var(--text); }
  @container conversation (max-width: 30rem) {
    header { padding: 0.25rem; border-bottom: var(--feature-rule); }
    strong span { max-width: min(34cqi, calc(100cqi - 4 * var(--ui-control-height) - 1.125rem)); }
    strong { overflow: hidden; }
  }
  @container conversation (max-width: 18rem) {
    header { grid-template-columns: auto minmax(0, 1fr) auto; gap: 0; }
    strong span { max-width: 100%; }
    div { flex-wrap: wrap; max-width: calc(2 * min(48px, 22cqi)); }
    button { width: min(var(--ui-control-height), max(44px, 22cqi)); }
  }
</style>
