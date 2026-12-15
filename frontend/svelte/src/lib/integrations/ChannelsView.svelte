<script lang="ts">
  import {
    createChannelsWorkspaceController,
    type ChannelsWorkspaceState,
  } from "./channels-workspace.ts";
  import type { ChannelDraft, ChannelRecordView } from "./channels-api.ts";
  import { channelHealth, healthLabel } from "./channels-draft.ts";
  import ChannelCard from "./ChannelCard.svelte";
  import ChannelEditor from "./ChannelEditor.svelte";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let view = $state<ChannelsWorkspaceState>({ kind: "loading" });
  let filterQuery = $state("");
  let editor = $state<ChannelRecordView | "new" | null>(null);
  let pending = $state("");
  let editorBusy = $state(false);
  let editorError = $state("");
  let notice = $state("");
  let controller: ReturnType<typeof createChannelsWorkspaceController> | undefined;

  let isOwner = $derived(role === "owner");

  let channels = $derived.by<ChannelRecordView[]>(() => (view.kind === "ready" ? view.workspace.channels : []));
  let workflowNames = $derived.by<Map<string, string>>(() => {
    const map = new Map<string, string>();
    if (view.kind === "ready") for (const workflow of view.workspace.workflows) map.set(workflow.id, workflow.name);
    return map;
  });

  let visible = $derived.by<ChannelRecordView[]>(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter((row) => {
      const health = channelHealth({
        enabled: row.enabled, connectionState: row.connectionState, connectionError: row.connectionError,
        lastCheckOk: row.lastCheck ? row.lastCheck.ok : null,
      });
      return `${row.name} ${row.provider} ${row.credentialUser} ${row.credentialConnection} ${health} ${healthLabel(health)} ${row.defaultTarget ?? ""} ${workflowNames.get(row.workflowId ?? "") ?? ""}`
        .toLowerCase().includes(q);
    });
  });

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (channels.length === 0) return "empty";
    return visible.length === 0 ? "no-filter-matches" : "ready";
  });

  export function refresh() {
    if (isOwner) void controller?.refresh();
  }

  async function runAction(label: string, action: () => Promise<boolean> | undefined) {
    if (pending || editor || !isOwner) return;
    notice = "";
    pending = label;
    try {
      await action();
    } finally {
      pending = "";
    }
  }

  function openEditor(target: ChannelRecordView | "new") {
    if (editor || pending) return;
    notice = "";
    editorError = "";
    editor = target;
  }

  function closeEditor() {
    editor = null;
    editorError = "";
  }

  async function save(draft: ChannelDraft) {
    if (!controller || editorBusy) return;
    editorBusy = true;
    editorError = "";
    const row = editor === "new" ? null : editor;
    const saving = controller;
    const ok = await saving.save(row, draft);
    if (saving !== controller) return;
    editorBusy = false;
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
      notice = "";
      editorBusy = false;
      editorError = "";
      filterQuery = "";
      view = { kind: "loading" };
      return;
    }
    const next = createChannelsWorkspaceController((state) => { view = state; });
    controller = next;
    void next.refresh();
    return () => {
      next.dispose();
      if (controller === next) controller = undefined;
    };
  });
</script>

<section aria-labelledby="channels-title" aria-busy={view.kind === "loading"} data-channels-state={stateTag}>
  <header class="feature-header ch-header">
    <h2 id="channels-title">Channels</h2>
    {#if isOwner}
      <div class="actions">
        <button type="button" disabled={view.kind === "loading" || !!pending || editorBusy} onclick={refresh}>
          {view.kind === "loading" ? "Loading..." : "Refresh"}
        </button>
        <button type="button" class="primary" disabled={view.kind !== "ready" || !!pending || !!editor} onclick={() => openEditor("new")}>Add channel</button>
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
        error={editorError}
        onSave={(draft) => void save(draft)}
        onCancel={closeEditor}
      />
    {/if}

    <div class="ch-filter-wrap">
      <label for="channels-filter" class="sr-only">Filter channels</label>
      <input id="channels-filter" type="search" bind:value={filterQuery} placeholder="Search channels or workflows" />
    </div>

    <div role="status" aria-live="polite">
      {#if view.kind === "loading"}
        <p>Loading configured channels...</p>
      {:else if view.kind === "error"}
        <p class="feedback error" role="alert">{view.message}</p>
        <div class="actions"><button type="button" onclick={refresh}>Retry</button></div>
      {:else if channels.length === 0}
        <div class="ch-empty">
          <h3>Connect MSO to a conversation channel</h3>
          <p>
            Add your Telegram or Discord bot in Integrations. Then select its credentials here to route messages to a workflow.
          </p>
          <div class="actions">
            <button type="button" class="primary" disabled={!!editor} onclick={() => openEditor("new")}>Add channel</button>
          </div>
        </div>
      {:else if visible.length === 0}
        <p>No channels match "{filterQuery.trim()}".</p>
        <button type="button" onclick={() => { filterQuery = ""; }}>Clear search</button>
      {:else}
        <div class="ch-grid" aria-label="Configured messaging channels">
          {#each visible as row (row.id)}
            {@const feedback = view.tests[row.id]}
            <ChannelCard
              {row}
              workflowName={row.workflowId ? workflowNames.get(row.workflowId) ?? null : null}
              {feedback}
              busy={!!pending || !!editor}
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
  .ch-filter-wrap { display: grid; min-width: 0; }

  .ch-filter-wrap input { width: 100%; min-width: 0; min-height: var(--ui-control-height); }
  .ch-grid { display: grid; gap: 0.625rem; grid-template-columns: repeat(auto-fit, minmax(min(25rem, 100%), 1fr)); min-width: 0; }
  .ch-empty { display: grid; gap: 0.5rem; padding: 0.875rem; border: 1px solid var(--border); border-radius: 0.5rem; background: var(--panel); }
  .ch-empty h3 { margin: 0; }
  .ch-empty p { margin: 0; font-size: 0.875rem; color: var(--muted); }
  section { display: grid; gap: 0.75rem; align-content: start; }
  .ch-header { margin: 0; }
  .ch-header .actions { display: flex; align-items: center; flex-wrap: wrap; }
  @container feature (max-width: 560px) {
    .ch-header .actions { width: 100%; max-width: none; }
    .ch-header .actions button { flex: 1 1 auto; min-height: var(--ui-control-height); }
  }
</style>
