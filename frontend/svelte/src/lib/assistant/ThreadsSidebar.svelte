<script lang="ts">
  import "./ThreadsSidebar.css";
  import { tick } from "svelte";
  import { formatRelativeTime } from "./assistant-presets";
  import RoomNavigation from "./RoomNavigation.svelte";
  import type { EndpointStatus, ThreadSummary, RoomPage } from "./assistant-types";

  let {
    compact = false, page, onPage, onSettings, threads, activeThreadId,
    status, note, inert = false,
    onSelect, onNew, onRename, onDelete, onReload, onClose,
  }: {
    compact?: boolean; page: RoomPage; onPage: (p: RoomPage) => void; onSettings: () => void; threads: ThreadSummary[];
    activeThreadId: string | null;
    inert?: boolean; status: EndpointStatus;
    note: string | null;
    onSelect: (id: string) => void;
    onNew: () => void;
    onRename: (id: string, title: string) => void;
    onDelete: (id: string) => Promise<boolean>;
    onReload: () => void;
    onClose?: () => void;
  } = $props();

  let query = $state("");
  let searchOpen = $state(false);
  let confirmDeleteId = $state<string | null>(null);
  let deletePending = $state(false);
  let editingId = $state<string | null>(null);
  let editingTitle = $state("");

  let visibleThreads = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return threads;
    return threads.filter((t) => t.title.toLowerCase().includes(needle));
  });

  let sidebar: HTMLElement;
  let pendingRow: HTMLElement | null;

  async function restoreRow() {
    const target = editingId ? ".icon-action" : ".danger-text";
    editingId = confirmDeleteId = null;
    await tick();
    pendingRow?.querySelector<HTMLButtonElement>(target)?.focus();
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (deletePending) return;
    if (editingId || confirmDeleteId) void restoreRow();
    else if (searchOpen) {
      query = "";
      searchOpen = false;
      void tick().then(() => sidebar.querySelector<HTMLButtonElement>(".find-chat")?.focus());
    } else onClose?.();
  }

  async function beginRename(thread: ThreadSummary) {
    confirmDeleteId = null;
    editingId = thread.id;
    editingTitle = thread.title;
    await tick();
    sidebar.querySelector<HTMLInputElement>(".rename-strip input")?.select();
  }

  function commitRename(id: string) {
    const clean = editingTitle.trim();
    if (clean) onRename(id, clean);
    void restoreRow();
  }

  async function confirmDelete(id: string) {
    if (deletePending) return;
    deletePending = true;
    const deleted = await onDelete(id);
    deletePending = false;
    if (deleted) confirmDeleteId = null;
    await tick();
    if (deleted) sidebar?.querySelector<HTMLButtonElement>(".create-chat")?.focus();
    else pendingRow?.querySelector<HTMLButtonElement>(".cancel-delete")?.focus();
  }
</script>

<svelte:window onkeydown={(event) => { if (sidebar?.contains(event.target as Node)) handleKey(event); }} />
<aside {inert} bind:this={sidebar} role={compact ? "dialog" : undefined} class="threads-pane" aria-label="Conversation threads">
  <div class="pane-head">
    <strong>Chats</strong>
    <button type="button" class="find-chat" aria-label="Search chats" title="Search chats" aria-expanded={searchOpen}
      onclick={async () => {
        searchOpen = !searchOpen;
        if (!searchOpen) query = "";
        else { await tick(); sidebar.querySelector<HTMLInputElement>("input[type=search]")?.focus(); }
      }}>
      <svg width="17" height="17" aria-hidden="true"><use href="#g-search" /></svg>
    </button>
    {#if onClose}
      <button type="button" class="hide-chats" onclick={onClose} aria-label="Close chats" title="Close chats">
        <svg width="19" height="19" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="3" width="16" height="14" rx="3"/><path d="M8 3v14m4-9 2 2-2 2"/></svg>
      </button>
    {/if}
  </div>

  <button type="button" class="create-chat" onclick={onNew}>
    <svg width="17" height="17" aria-hidden="true"><use href="#g-compose" /></svg>
    New chat
  </button>
  <RoomNavigation {page} {onPage} />
  {#if searchOpen}
    <input type="search" aria-label="Search chats" bind:value={query} placeholder="Search chats" autocomplete="off" />
  {/if}
  <h3>Recent chats <span>{visibleThreads.length}</span></h3>

  <div class="thread-list" role={visibleThreads.length ? "list" : undefined}>
    {#if status === "loading" && threads.length === 0}
      <p class="pane-empty" role="status">Loading threads...</p>
    {:else if visibleThreads.length === 0 && (query.trim() || !note)}
      <p class="pane-empty">{query.trim() ? "No matching chats." : "No chats yet."}</p>
    {:else}
      {#each visibleThreads as thread (thread.id)}
        <div class="thread-row" class:active={thread.id === activeThreadId} role="listitem">
          {#if confirmDeleteId === thread.id}
            <div class="confirm-strip" role="group" aria-label={`Confirm delete ${thread.title}`}>
              <span class="confirm-label">Delete “{thread.title}”?</span>
              <div class="confirm-actions">
                <button type="button" class="compact-btn danger" disabled={deletePending} onclick={() => confirmDelete(thread.id)}>
                  {deletePending ? "Deleting..." : "Confirm"}
                </button>
                <button type="button" class="compact-btn cancel-delete" disabled={deletePending} onclick={restoreRow}>Cancel</button>
              </div>
            </div>
          {:else if editingId === thread.id}
            <form class="rename-strip" onsubmit={(e) => { e.preventDefault(); commitRename(thread.id); }}>
              <input
                type="text"
                aria-label="Rename thread"
                bind:value={editingTitle}
                maxlength="120"
                required
              />
              <button type="submit" class="compact-btn primary">Save</button>
              <button type="button" class="compact-btn" onclick={restoreRow}>Cancel</button>
            </form>
          {:else}
            <button
              type="button"
              class="thread-select"
              title={thread.title}
              aria-current={thread.id === activeThreadId ? "true" : undefined}
              onclick={() => onSelect(thread.id)}
            >
              <span class="thread-title">{thread.title}</span>
              <span class="thread-time">{formatRelativeTime(thread.updatedAt)}</span>
            </button>
            <div class="thread-item-actions">
              <button
                type="button"
                class="icon-action"
                title="Rename chat"
                aria-label={`Rename ${thread.title}`}
                disabled={deletePending}
                onclick={(e) => { pendingRow = e.currentTarget.closest(".thread-row"); void beginRename(thread); }}
              >
                <svg width="16" height="16" aria-hidden="true"><use href="#g-compose" /></svg>
              </button>
              <button
                type="button"
                class="icon-action danger-text"
                title="Delete chat"
                aria-label={`Delete ${thread.title}`}
                disabled={deletePending}
                onclick={async (e) => {
                  pendingRow = e.currentTarget.closest(".thread-row");
                  confirmDeleteId = thread.id;
                  editingId = null;
                  await tick();
                  pendingRow?.querySelector<HTMLButtonElement>(".confirm-actions button:last-child")?.focus();
                }}
              >
                <svg width="16" height="16" aria-hidden="true"><use href="#g-trash" /></svg>
              </button>
            </div>
          {/if}
        </div>
      {/each}
    {/if}
  </div>
  {#if note}
    <p class="pane-note" role="status">{note}</p>
  {/if}
  {#if note || status === "offline"}
    <button type="button" disabled={status === "loading"} onclick={onReload}>Reload chats</button>
  {/if}
  <button type="button" class="room-owner" onclick={onSettings} title="Open Settings">
    <span>Owner</span><small>AI Models</small>
    <svg width="18" height="18" aria-hidden="true"><use href="#g-gear" /></svg>
  </button>
</aside>
