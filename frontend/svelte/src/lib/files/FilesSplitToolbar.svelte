<script lang="ts">
  import { tick } from "svelte";
  import FilesMenu from "./FilesMenu.svelte";
  import type { SplitDirectory } from "./split-directory.svelte.ts";
  import { buildPathSegments } from "./files-path-utils.ts";

  let { pane, vertical, onToggleDirection, onClose }: {
    pane: SplitDirectory; vertical: boolean; onToggleDirection?: () => void; onClose: () => void;
  } = $props();
  let title = $derived(pane.view.kind === "ready"
    ? buildPathSegments(pane.view.path, pane.view.roots).at(-1)?.label : pane.view.path);
  let searching = $state(false), input = $state<HTMLInputElement>(), trigger = $state<HTMLButtonElement>();
  export async function search() {
    searching = true;
    await tick();
    input?.focus();
    input?.select();
  }
  async function endSearch() {
    pane.query = "";
    searching = false;
    await tick();
    trigger?.focus();
  }
</script>

<header class="pane-heading split-pane-head">
  {#if searching || pane.query}
    <input type="search" aria-label="Filter split pane" placeholder="Search" bind:this={input} bind:value={pane.query}
      onkeydown={(e) => { if (e.key === "Escape") { e.preventDefault(); void endSearch(); } }} />
    <button type="button" onclick={endSearch}>Done</button>
  {:else}
    <div class="pane-group">
      <button type="button" disabled={pane.index <= 0} aria-label="Split back" title="Back" onclick={() => pane.step(-1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>
      </button>
      <button type="button" disabled={pane.index + 1 >= pane.history.length} aria-label="Split forward" title="Forward" onclick={() => pane.step(1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
      </button>
      <button type="button" disabled={pane.view.kind !== "ready" || !pane.view.parent} aria-label="Split parent folder" title="Parent folder" onclick={() => pane.up()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 11 7-7 7 7m-7-7v16"/></svg>
      </button>
    </div>
    <strong class="split-pane-title" title={pane.view.path}>{title || pane.view.path}</strong>
    <div class="pane-group split-pane-actions">
      <button type="button" aria-label="Search secondary folder" title="Search" bind:this={trigger} onclick={search}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>
      </button>
      <FilesMenu label="Secondary folder actions" iconOnly>
        <button type="button" onclick={() => { pane.mode = pane.mode === "list" ? "grid" : "list"; }}>{pane.mode === "list" ? "Icons" : "List"}</button>
        {#if onToggleDirection}<button type="button" onclick={onToggleDirection}>{vertical ? "Side" : "Stack"}</button>{/if}
        <button type="button" onclick={() => void pane.ctrl?.refresh()}>Refresh</button>
        <button type="button" class="pane-forward" disabled={pane.index + 1 >= pane.history.length} onclick={() => pane.step(1)}>Split forward</button>
        <button type="button" class="pane-parent" disabled={pane.view.kind !== "ready" || !pane.view.parent} onclick={() => pane.up()}>Split parent folder</button>
        <hr />
        {#each ["name", "size", "mtime", "kind"] as field}
          <button type="button" aria-pressed={pane.field === field} onclick={() => pane.sort(field as typeof pane.field)}>
            Sort by {field === "mtime" ? "date" : field} {pane.field === field ? (pane.direction === "asc" ? "↑" : "↓") : ""}
          </button>
        {/each}
        <button type="button" aria-pressed={pane.hidden} onclick={() => { pane.hidden = !pane.hidden; }}>Hidden files</button>
      </FilesMenu>
    </div>
  {/if}
  <button type="button" aria-label="Close split pane" title="Close split pane" onclick={(event) => {
    event.currentTarget.closest<HTMLElement>(".files-shell")?.focus({ preventScroll: true });
    onClose();
  }}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
  </button>
</header>
