<script lang="ts">
  import { onMount } from "svelte";
  import {
    filterFilesCommands,
    type FilesCommandId,
    type FilesCommandItem,
  } from "./files-commands.ts";

  let {
    uid,
    commands,
    onRun,
    onClose,
  }: {
    uid: string;
    commands: readonly FilesCommandItem[];
    onRun: (id: FilesCommandId) => void;
    onClose: () => void;
  } = $props();

  let query = $state("");
  let activeIndex = $state(0);
  let inputEl = $state<HTMLInputElement | undefined>(undefined);

  let filtered = $derived(filterFilesCommands(query, commands));

  $effect(() => {
    void query;
    activeIndex = 0;
  });

  onMount(() => {
    queueMicrotask(() => inputEl?.focus());
  });

  function runCommand(item: FilesCommandItem | undefined) {
    if (!item || item.disabled) return;
    onRun(item.id);
    onClose();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) activeIndex = (activeIndex + 1) % filtered.length;
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) activeIndex = (activeIndex - 1 + filtered.length) % filtered.length;
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      runCommand(filtered[activeIndex]);
    }
  }
</script>

<section class="quick-jump-panel files-cmd-palette" aria-label="Files command palette" data-files-command-palette>
  <div class="quick-jump-bar">
    <label class="sr-only" for={`${uid}-cmd-palette`}>Search file commands</label>
    <input
      id={`${uid}-cmd-palette`}
      bind:this={inputEl}
      type="search"
      bind:value={query}
      placeholder="Type a Files command or shortcut..."
      autocomplete="off"
      onkeydown={handleKeydown}
    />
    <button type="button" class="compact-btn" onclick={onClose}>Close</button>
  </div>

  {#if filtered.length === 0}
    <p class="qj-empty">No matching Files commands.</p>
  {:else}
    <ul class="quick-jump-list" role="listbox" aria-label="Available commands">
      {#each filtered as item, idx (item.id)}
        <li>
          <button
            type="button"
            role="option"
            class="quick-jump-item"
            class:active={idx === activeIndex}
            aria-selected={idx === activeIndex}
            disabled={item.disabled}
            onmouseenter={() => { activeIndex = idx; }}
            onclick={() => runCommand(item)}
          >
            <span class="badge-chip">{item.group}</span>
            <span class="qj-label">{item.label}</span>
            {#if item.detail}<span class="cmd-detail">{item.detail}</span>{/if}
            {#if item.shortcut}<kbd class="cmd-kbd">{item.shortcut}</kbd>{/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  <div class="cmd-palette-foot">
    <span>{filtered.length} commands</span>
    <span>Arrows to move · Enter to run · Esc to close</span>
  </div>
</section>
