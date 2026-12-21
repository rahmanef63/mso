<script lang="ts">
  import {
    createChannelsWorkspaceController,
    type ChannelsWorkspaceState,
  } from "./channels-workspace.ts";
  import type { ChannelDraft, ChannelRecordView } from "./channels-api.ts";
  import { channelHealth, healthLabel } from "./channels-draft.ts";
  import ChannelCard from "./ChannelCard.svelte";
  import ChannelEditor from "./ChannelEditor.svelte";
  import NoMatches from "../shell/NoMatches.svelte";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let view = $state<ChannelsWorkspaceState>({ kind: "loading" });
  let filterQuery = $state("");
  let editor = $state<ChannelRecordView | "new" | null>(null);
  let pending = $state("");
  let editorBusy = $state(false);
  let editorError = $state("");
  let notice = $state("");
  let actionRun = 0;
  let controller: ReturnType<typeof createChannelsWorkspaceController> | undefined;

  let isOwner = $derived(role === "owner");

  let channels = $derived.by<ChannelRecordView[]>(() => (view.kind === "ready" ? view.workspace.channels : []));
  let workflowNames = $derived.by<Map<string, string>>(() => {
    const map = new Map<string, string>();
    if (view.kind === "ready") for (const workflow of view.workspace.workflows) map.set(workflow.id, workflow.name);
    return map;
  });

  let visible = $derived.by<ChannelRecordView[]>(() => {
    const words = filterQuery.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return channels;
    return channels.filter((row) => {
      const health = channelHealth({
        enabled: row.enabled, connectionState: row.connectionState, connectionError: row.connectionError,
        lastCheckOk: row.lastCheck ? row.lastCheck.ok : null,
      });
      const searchable = [
        row.name, row.provider, row.credentialUser, row.credentialConnection, health, healthLabel(health),
        row.defaultTarget, workflowNames.get(row.workflowId ?? ""),
      ].join(" ").toLowerCase();
      return words.every(word => searchable.includes(word));
    });
  });

  let editorStale = $derived.by(() => {
    const original = editor;
    return original !== null && original !== "new" && view.kind === "ready"
      && channels.find(row => row.id === original.id)?.updatedAt !== original.updatedAt;
  });

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (channels.length === 0) return "empty";
    return visible.length === 0 ? "no-filter-matches" : "ready";
  });

  export function refresh() {
    if (isOwner && !pending && !editorBusy) void controller?.refresh();
  }

  async function runAction(label: string, action: () => Promise<boolean> | undefined) {
    if (pending || editor || !isOwner) return;
    const run = ++actionRun;
    notice = "";
    pending = label;
    try {
      await action();
    } finally {
      if (run === actionRun) pending = "";
    }
  }

  function openEditor(target: ChannelRecordView | "new") {
    if (!isOwner || view.kind !== "ready" || editor || pending) return;
    notice = "";
    editorError = "";
    editor = target;
  }

  function closeEditor() {
    editor = null;
    editorError = "";
  }

  async function save(draft: ChannelDraft) {
    if (!isOwner || !controller || !editor || editorBusy || editorStale) return;
    editorBusy = true;
    editorError = "";
    const row = editor === "new" ? null : editor;
    const saving = controller;
    const ok = await saving.save(row, draft);
    if (saving !== controller) return;
    editorBusy = false;
    if (!editor) return;
    if (ok) {
      notice = row ? `${draft.name} updated.` : `${draft.name} created.`;
      editor = null;
      return;
    }
    editorError = "The channel was not saved. Your draft is still here; reload the list to compare revisions.";
  }

  $effect(() => {
    if (!isOwner) {
      controller?.dispose();
      controller = undefined;
      editor = null;
      pending = "";
      actionRun++;
      notice = "";
      editorBusy = false;
      editorError = "";
      filterQuery = "";
      view = { kind: "loading" };
      return;
    }
    const next = createChannelsWorkspaceController((state) => {
      view = state;
      if (state.kind === "error" && state.forbidden) closeEditor();
    });
    controller = next;
    void next.refresh();
    return () => {
      next.dispose();
      if (controller === next) controller = undefined;
    };
  });
</script>

<section aria-labelledby="channels-title" aria-busy={isOwner && view.kind === "loading"} data-channels-state={stateTag}>
  <header class="feature-header ch-header">
    <h2 id="channels-title" class="app-title">Channels</h2>
    {#if isOwner}
      {#if channels.length}
        <label class="utility-search">
          <span class="sr-only">Filter channels</span>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><use href="#g-search" /></svg>
          <input id="channels-filter" type="search" bind:value={filterQuery} placeholder="Search channels or workflows" />
        </label>
      {/if}
      <div class="actions">
        <button type="button" disabled={view.kind === "loading" || !!pending || editorBusy} onclick={refresh}>
          {view.kind === "error" ? "Retry" : "Refresh"}
        </button>
        {#if view.kind === "ready"}
          <button type="button" class="primary" disabled={!!pending} onclick={() => openEditor("new")}>Add channel</button>
        {/if}
      </div>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to view, test and edit messaging channels. Sign in from an Owner device to check
      channel connectivity.
    </p>
  {:else}
    {#if pending}<p class="feedback pending" role="status">{pending}</p>{/if}
    {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}

    {#if editor}
      <ChannelEditor
        row={editor === "new" ? null : editor}
        credentials={view.kind === "ready" ? view.workspace.credentials : []}
        workflows={view.kind === "ready" ? view.workspace.workflows : []}
        groups={view.kind === "ready" ? view.workspace.groups : []}
        busy={editorBusy}
        blocked={view.kind !== "ready" || editorStale}
        error={view.kind === "error" ? view.message : editorStale
          ? "This channel changed since you opened it. Copy any edits you want to keep, then close and reopen the channel."
          : editorError}
        onRefresh={view.kind === "error" ? refresh : undefined}
        onSave={(draft) => void save(draft)}
        onCancel={closeEditor}
      />
    {/if}

    <div>
      {#if view.kind === "loading"}
        <p role="status">Loading configured channels...</p>
      {:else if view.kind === "error"}
        <p class="feedback error" role="alert">{view.message}</p>
      {:else if channels.length === 0}
        <div class="ch-empty">
          <h3>Connect MSO to a conversation channel</h3>
          <p>
            Add your Telegram or Discord bot in Integrations. Then select its credentials here to route messages to a workflow.
          </p>
        </div>
      {:else if visible.length === 0}
        <NoMatches message="No channels match your search." reset={() => { filterQuery = ""; }} />
      {:else}
        <div class="ch-grid" aria-label="Configured messaging channels">
          {#each visible as row (row.id)}
            {@const feedback = view.tests[row.id]}
            <ChannelCard
              {row}
              workflowName={row.workflowId ? workflowNames.get(row.workflowId) ?? null : null}
              {feedback}
              busy={!!pending}
              onEdit={() => openEditor(row)}
              onToggle={(enabled) => void runAction(`Updating ${row.name}…`, () => controller?.toggle(row.id, enabled))}
              onDelete={() => void runAction(`Deleting ${row.name}…`, () => controller?.remove(row.id))}
              onTest={() => void runAction(`Testing ${row.name}…`, () => controller?.runTest(row.id))}
              onSend={(target, text) => void runAction(`Sending a message via ${row.name}…`, () => controller?.send(row.id, target, text))}
            />
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .utility-search { flex: 1 1 17rem; }
  .ch-grid { display: grid; gap: var(--feature-gap); grid-template-columns: repeat(auto-fit, minmax(min(25rem, 100%), 1fr)); min-width: 0; }
  .ch-empty { display: grid; gap: var(--feature-gap); padding: var(--feature-gap, 0.75rem); border-radius: var(--feature-panel-radius); background: var(--feature-panel); }
  .ch-empty h3 { margin: 0; }
  .ch-empty p { margin: 0; font-size: 0.875rem; color: var(--muted); }
  section { display: grid; gap: var(--feature-gap); align-content: start; min-width: 0; }
  .ch-header { margin: 0; }
  .ch-header .actions { margin-inline-start: auto; }
</style>
