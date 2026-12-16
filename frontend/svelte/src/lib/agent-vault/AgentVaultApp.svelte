<script lang="ts">
  import "./AgentVaultApp.css";
  import { tick } from "svelte";
  import { deleteWinStateKey, getWinState, setWinState } from "../shell/window-feature-state";
  import {
    createAgentVaultController,
    type AgentVaultKind,
    type AgentVaultNote,
    type AgentVaultSnapshot,
    type AgentVaultViewState,
  } from "./agent-vault-api.ts";
  import { resolveNoteLink } from "./note-links.ts";
  import { readVaultBacklinks } from "./vault-backlinks.ts";
  import NotePreview from "./NotePreview.svelte";
  import VaultTree from "./VaultTree.svelte";
  import VaultPanel from "./VaultPanel.svelte";

  let { role = null, winId }: { role?: "viewer" | "operator" | "owner" | null; winId?: string } = $props();
  const uid = $props.id();
  type ReaderState = { project: string; path?: string; filter: string; kind: string; reading: boolean };

  const KINDS: AgentVaultKind[] = ["overview", "agent", "project", "progress", "inbox", "memory"];

  let view = $state<AgentVaultViewState>({ kind: "loading", project: "" });
  let projectInput = $state("");
  let filter = $state("");
  let kind = $state("all");
  let space = $state<HTMLDivElement>();
  let reading = $state(false);
  let backlinks = $state<AgentVaultNote[] | null>(null);
  let controller: ReturnType<typeof createAgentVaultController> | undefined;

  let isOwner = $derived(role === "owner");

  let activeSnapshot = $derived.by<AgentVaultSnapshot | null>(() => {
    if (view.kind !== "ready") return null;
    const { current, snapshots } = view.vault.state;
    if (current) {
      const exact = snapshots.find((snapshot) => snapshot.id === current);
      if (exact) return exact;
    }
    return snapshots[0] ?? null;
  });

  let note = $derived.by<AgentVaultNote | null>(() => {
    const open = view.kind === "ready" ? view.vault.note : undefined;
    if (!open || !activeSnapshot) return null;
    return activeSnapshot.notes.find((item) => item.path === open.path)
      ?? { path: open.path, title: open.path.split("/").pop() ?? open.path, kind: "overview", source: "" };
  });

  let noteContent = $derived(view.kind === "ready" ? view.vault.note?.content ?? null : null);
  let busy = $derived(view.kind === "loading" || (view.kind === "ready" && (view.syncing || view.readingNote)));

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (!activeSnapshot || activeSnapshot.notes.length === 0) return "empty";
    return "ready";
  });

  function formatTime(iso: string | null): string {
    if (!iso) return "Never";
    const parsed = Date.parse(iso);
    return Number.isNaN(parsed) ? iso : new Date(parsed).toLocaleString();
  }

  function handleLoad(event?: Event) {
    event?.preventDefault();
    if (!isOwner || busy) return;
    filter = ""; kind = "all";
    reading = false;
    backlinks = null;
    void controller?.load({ project: projectInput });
  }

  function handleSync() {
    if (isOwner && !busy) void controller?.sync();
  }

  async function openNote(path: string) {
    if (!isOwner || view.kind !== "ready" || view.syncing) return;
    reading = true;
    const pending = controller?.load({ note: path });
    await tick();
    const back = space?.querySelector<HTMLButtonElement>(".av-back");
    if (back?.getClientRects().length && !space?.querySelector(".av-reader")?.contains(document.activeElement)) back.focus();
    await pending;
    if (!reading || note?.path !== path) return;
    if (document.activeElement === back || !space?.contains(document.activeElement)) return;
    space?.querySelector<HTMLElement>(".av-note-title")?.focus();
  }

  function resolveLink(target: string, wiki: boolean): string | undefined {
    if (!activeSnapshot) return undefined;
    return resolveNoteLink(activeSnapshot.notes, note?.path ?? "", target, wiki)?.path;
  }

  export function refresh() {
    if (isOwner && !busy) void controller?.load({ note: note?.path });
  }

  $effect(() => {
    if (!isOwner) {
      view = { kind: "loading", project: "" };
      projectInput = ""; filter = ""; kind = "all"; reading = false;
      deleteWinStateKey(winId, "agent-vault.reader");
      controller?.dispose();
      controller = undefined;
      return;
    }
    const saved = getWinState<ReaderState>(winId, "agent-vault.reader", { project: "", filter: "", kind: "all", reading: false });
    projectInput = saved.project;
    filter = saved.filter;
    kind = saved.kind;
    reading = saved.reading;
    const next = createAgentVaultController((s) => { view = s; });
    controller = next;
    void next.load({ project: saved.project, note: saved.path });
    return () => {
      next.dispose();
      if (controller === next) controller = undefined;
    };
  });

  $effect(() => {
    if (isOwner && view.kind === "ready" && !view.readingNote) {
      setWinState(winId, "agent-vault.reader", {
        project: view.vault.state.project.path, path: view.vault.note?.path, filter, kind, reading,
      });
    }
  });

  $effect(() => {
    backlinks = null;
    const snapshot = activeSnapshot;
    const path = note?.path;
    if (!isOwner || view.kind !== "ready" || view.readingNote || !snapshot || !path) return;
    const controllerRef = new AbortController();
    void readVaultBacklinks(view.vault.state.root, view.vault.state.project.path, snapshot.notes, path, controllerRef.signal)
      .then((rows) => { if (!controllerRef.signal.aborted) backlinks = rows; })
      .catch(() => { if (!controllerRef.signal.aborted) backlinks = null; });
    return () => controllerRef.abort();
  });

</script>

<section aria-labelledby={`${uid}-title`} aria-busy={isOwner && busy} data-agent-vault-state={stateTag}>
  <header class="feature-header">
    <div class="av-title-wrap">
      <h2 class="app-title" id={`${uid}-title`}>Agent Vault</h2>
      {#if isOwner && view.kind === "ready"}<strong>{view.vault.state.project.name}</strong>{/if}
      {#if activeSnapshot?.truncated}<span class="pill" data-tone="warn">partial</span>{/if}
    </div>
    {#if isOwner && view.kind === "ready"}
      <div class="actions">
        <button type="button" class="primary" disabled={busy} onclick={handleSync}>
          {view.syncing ? "Syncing..." : "Sync Vault"}
        </button>
      </div>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to inspect or sync the agent vault. Sign in from an Owner device to view repository snapshots and notes.
    </p>
  {:else}
    <details class="av-source" open={!note}>
      <summary>Repository and storage</summary>
      <form class="av-controls" onsubmit={handleLoad}>
        <div class="field">
          <label for={`${uid}-project`}>Repository</label>
          <input id={`${uid}-project`} type="text" bind:value={projectInput} placeholder="Repository id, name, or path" />
        </div>
        <button type="submit" disabled={busy}>{view.kind === "loading" ? "Loading..." : "Load"}</button>
      </form>
      {#if view.kind === "ready"}
        <p class="av-meta">{view.vault.state.snapshots.length} {view.vault.state.snapshots.length === 1 ? "snapshot" : "snapshots"}
          {#if activeSnapshot} · Captured {formatTime(activeSnapshot.capturedAt)}{/if}</p>
        <p class="av-meta">Vault root: <code>{view.vault.state.root}</code></p>
        <p class="av-meta">Refreshed: {formatTime(view.vault.state.refreshedAt)}</p>
      {/if}
    </details>

    {#if view.kind === "loading"}
      <p role="status">Loading agent vault...</p>
    {:else if view.kind === "error"}
      <p class="feedback error" role="alert">{view.message}</p>
    {:else}
      {#if view.notice}<p class="feedback ok" role="status">{view.notice}</p>{/if}
      {#if view.actionError}<p class="feedback error" role="alert">{view.actionError}</p>{/if}

      {#if !activeSnapshot || activeSnapshot.notes.length === 0}
        <div class="av-empty">
          <p>No snapshots or notes have been captured yet. Press Sync Vault to build one.</p>
        </div>
      {:else}
        <div class="av-workspace" bind:this={space} class:reading>
          <button type="button" class="av-back" onclick={async () => {
            reading = false;
            await tick();
            (space?.querySelector<HTMLButtonElement>(".vault-note.selected") ?? space?.querySelector("input"))?.focus();
          }}>Back to notes</button>
          <VaultTree
            notes={activeSnapshot.notes}
            selectedPath={note?.path ?? null}
            {filter}
            {kind}
            kinds={KINDS}
            onfilter={(value) => { filter = value; }}
            onkind={(value) => { kind = value; }}
            onopen={openNote}
            syncing={view.syncing}
          />

          <article class="av-reader" aria-label="Note reader" aria-busy={view.readingNote}>
            {#if view.readingNote}
              <p role="status" class="av-meta">Loading note...</p>
            {:else if view.vault.note}
              <h3 class="av-note-title" tabindex="-1">{note?.title}</h3>
              <p class="av-breadcrumb">{view.vault.note.path}</p>
              <NotePreview content={view.vault.note.content} resolve={resolveLink} onopen={openNote} />
            {:else}
              <p class="av-meta">Choose a note from the tree to read it. Wikilinks jump between notes in this snapshot.</p>
            {/if}
          </article>

          {#if !view.readingNote}
            <VaultPanel note={note} content={noteContent} snapshot={activeSnapshot} {backlinks} onopen={openNote} />
          {/if}
        </div>
      {/if}
    {/if}
  {/if}
</section>
