<script lang="ts">
  let { title, showThreads, showInspector, onHistory, onNew, onTools }: {
    title: string | null;
    showThreads: boolean;
    showInspector: boolean;
    onHistory: () => void;
    onNew: () => void;
    onTools: () => void;
  } = $props();
</script>

<header class="chat-header" aria-label="Conversation header">
  {#if !showThreads}
    <button type="button" class="show-chats" aria-label="Open chats" title="Open chats" onclick={onHistory}>
      <svg width="19" height="19" aria-hidden="true"><use href="#g-list" /></svg>
    </button>
  {/if}
  <strong title={title ?? "New chat"}>{title || "New chat"}</strong>
  {#if !showThreads}
    <button type="button" aria-label="New chat" title="New chat" onclick={onNew}>
      <svg width="19" height="19" aria-hidden="true"><use href="#g-compose" /></svg>
    </button>
  {/if}
  <button type="button" class="tools-toggle" aria-expanded={showInspector}
    aria-label="Profiles & Tools" title="Profiles, playbooks, tools and sessions" onclick={onTools}>
    <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.7" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M15 4v16" />
    </svg>
  </button>
</header>

<style>
  .chat-header {
    display: flex;
    align-items: center;
    flex: none;
    gap: 0.375rem;
    min-height: max(3.1875rem, var(--ui-control-height));
    width: 100%;
    border-bottom: var(--feature-rule);
    padding: 0 0.75rem;
  }
  strong {
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 0.9375em;
    font-weight: 600;
  }
  button {
    display: grid;
    place-items: center;
    flex: none;
    padding: 0;
    width: var(--ui-control-height);
    border-radius: var(--ui-control-radius);
    background: transparent;
    color: var(--muted);
  }
  button:is(:hover, [aria-expanded="true"]) { background: var(--fill); color: var(--text); }
  @container conversation (max-width: 30rem) {
    .chat-header { padding-inline: 0.25rem; gap: 0.125rem; }
  }
</style>
