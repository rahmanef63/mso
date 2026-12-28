<script lang="ts">
  import { tick } from "svelte";
  import FilesEntryLabel from "./FilesEntryLabel.svelte";
  import { pathBaseName } from "./files-path-utils.ts";
  import type { BranchRow, folderBranches } from "./files-branches.ts";
  import "./files-columns.css";

  let { root, branches, rowsFor, busy, activate, selected, onSelectNames, onNavigatePath }: {
    root: string;
    branches: ReturnType<typeof folderBranches>;
    rowsFor: (path: string, depth: number) => BranchRow[];
    busy: boolean;
    activate: (row: BranchRow, event: MouseEvent) => void;
    selected: (row: BranchRow) => boolean;
    onSelectNames: (names: string[]) => void;
    onNavigatePath: (path: string) => void;
  } = $props();

  let viewport: HTMLDivElement;
  let trail = $state<string[]>([]);
  // A filtered or hidden ancestor must also hide its descendants.
  const panes = $derived.by(() => {
    const result = [];
    let path = root;
    for (let depth = 0; ; depth++) {
      const rows = rowsFor(path, depth);
      result.push({ path, rows, status: branches.folders.get(path)?.status });
      const next = rows.find(row => row.fullPath === trail[depth] && row.entry.kind === "dir");
      if (!next) return result;
      path = next.fullPath;
    }
  });

  function reveal(depth: number) {
    const pane = viewport?.children[depth] as HTMLElement | undefined;
    pane?.scrollIntoView({ block: "nearest", inline: "nearest" });
    return pane;
  }

  async function back(depth: number) {
    const parent = viewport.children[depth - 1]?.querySelector<HTMLElement>(".column-item[aria-expanded=true]");
    trail = trail.slice(0, depth - 1);
    await tick();
    reveal(depth - 1);
    parent?.focus();
  }

  async function open(row: BranchRow, event: MouseEvent | KeyboardEvent) {
    if (busy) return;
    const { depth, fullPath, entry } = row;
    if (entry.kind !== "dir" || event.ctrlKey || event.metaKey || event.shiftKey) {
      if (event instanceof MouseEvent) {
        trail = trail.slice(0, depth);
        activate(row, event);
      }
      return;
    }
    onSelectNames(depth ? [] : [entry.name]);
    trail = [...trail.slice(0, depth), fullPath];
    const loading = branches.load(fullPath);
    await tick();
    const pane = reveal(depth + 1);
    if (event.detail !== 0 || !pane) return;
    const start = document.activeElement;
    await loading;
    await tick();
    if (document.activeElement === start && pane.isConnected) {
      (pane.querySelector<HTMLElement>(".column-item, .column-retry") ?? pane.querySelector<HTMLElement>(".column-title"))?.focus();
    }
  }

  function key(event: KeyboardEvent, depth: number, row?: BranchRow) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowLeft" && depth) void back(depth);
    else if (event.key === "ArrowRight" && row?.entry.kind === "dir") void open(row, event);
    else if (row && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      const buttons = viewport.children[depth].querySelectorAll<HTMLElement>(".column-item");
      const here = Array.from(buttons).indexOf(event.currentTarget as HTMLElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : here + (event.key === "ArrowDown" ? 1 : -1);
      buttons[next]?.focus();
    } else return;
    event.preventDefault();
  }
</script>

<div class="folder-columns" data-view-mode="browser" bind:this={viewport}>
  {#each panes as pane, depth (pane.path)}
    <section class="folder-column" aria-label={pane.path} data-drop-dir={pane.path}>
      <header>
        {#if depth}
          <button type="button" aria-label="Back to parent column" onkeydown={(e) => key(e, depth)} onclick={() => back(depth)}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5"/></svg>
          </button>
          <button type="button" class="column-title" disabled={busy} title={pane.path}
            aria-label={`Open folder ${pane.path}`} onclick={() => onNavigatePath(pane.path)}
            onkeydown={(e) => key(e, depth)}>{pathBaseName(pane.path)}</button>
        {:else}
          <strong class="column-title" title={pane.path}>{pathBaseName(pane.path) || pane.path}</strong>
        {/if}
      </header>
      <div class="column-body">
        {#each pane.rows as row (row.fullPath)}
          {@const folder = row.entry.kind === "dir"}
          {@const expanded = panes[depth + 1]?.path === row.fullPath}
          <button class="column-item" class:selected={expanded || selected(row)}
            type="button" title={row.entry.name} disabled={busy} aria-expanded={folder ? expanded : undefined}
            data-entry-open={row.entry.name} data-entry-row={depth === 0 ? row.entry.name : undefined}
            draggable={!busy} data-drag-handle data-entry-name={row.entry.name} data-entry-dir={pane.path} data-entry-kind={row.entry.kind}
            data-drop-dir={folder ? row.fullPath : undefined}
            onclick={(event) => open(row, event)} onkeydown={(event) => key(event, depth, row)}>
            <FilesEntryLabel entry={row.entry} folder={row.folder} thumbnails />
            {#if folder}<svg class="column-next" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>{/if}
          </button>
        {:else}
          {#if pane.status === "error"}
            <button class="column-retry" type="button" disabled={busy} onclick={() => branches.load(pane.path)}
              onkeydown={(e) => key(e, depth)}>Could not load folder. Retry</button>
          {:else}
            <p class="column-status" role="status">
              {pane.status === "loading" ? "Loading folder…" : "No visible items"}
            </p>
          {/if}
        {/each}
      </div>
    </section>
  {/each}
</div>
