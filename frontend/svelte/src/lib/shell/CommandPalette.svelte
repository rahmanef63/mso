<script lang="ts">
  import { tick } from "svelte";
  import { trapFocus } from "./focus-scope.ts";
  import { filterCommands, type CommandItem } from "./command-palette.ts";
  import type { ChromeProfile } from "./chrome-profile.ts";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import UtilityIcon from "./UtilityIcon.svelte";
  import "./command-palette.css";

  let { open, items, chrome, onClose }: {
    open: boolean;
    items: CommandItem[];
    chrome: ChromeProfile;
    onClose: () => void;
  } = $props();

  const symbols: Record<string, string> = {
    "control-center": "sliders", "force-quit": "xmark",
    "lock-screen": "lock", shortcuts: "info", notifications: "bell",
    "theme-presets": "sun", "switch-apps": "grid", "hot-corners": "gear",
  };
  let query = $state("");
  let index = $state(0);
  let inputEl = $state<HTMLInputElement>();
  let listEl = $state<HTMLUListElement>();
  let results = $derived(filterCommands(items, query));
  let selected = $derived(Math.min(index, results.length - 1));
  let activeId = $derived(selected < 0 ? undefined : `cmd-opt-${results[selected].id}`);

  $effect(() => {
    if (!open) return;
    query = "";
    index = 0;
    void tick().then(() => inputEl?.focus({ preventScroll: true }));
  });

  function revealSelection() {
    listEl?.children[selected]?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  function watchSize(list: HTMLUListElement) {
    const observer = new ResizeObserver(revealSelection);
    observer.observe(list);
    return () => observer.disconnect();
  }

  function search(value: string) {
    query = value;
    index = 0;
    if (listEl) listEl.scrollTop = 0;
  }

  function clearQuery() {
    search("");
    inputEl?.focus({ preventScroll: true });
  }

  function runCommand(item: CommandItem) {
    onClose();
    item.run();
  }

  function handleKey(event: KeyboardEvent) {
    if (!open || event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.target === inputEl && results.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        index = (selected + step + results.length) % results.length;
        revealSelection();
      } else if (event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) runCommand(results[selected]);
      }
    }
  }
</script>

<svelte:window onkeydown={handleKey} />

{#if open}
  <div class="palette-layer" data-chrome={chrome}>
    <button type="button" class="palette-backdrop" aria-label="Close command palette"
      tabindex="-1" onclick={onClose}></button>
    <div class="palette-dialog" {@attach trapFocus} role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="palette-header">
        <div class="palette-search">
          <UtilityIcon name="search" size={21} />
          <input
            id="shell-command-input" bind:this={inputEl} type="search"
            aria-label="Search commands" placeholder="Search commands" autocomplete="off"
            autocapitalize="off" spellcheck="false" role="combobox" aria-autocomplete="list"
            aria-expanded={results.length > 0} aria-controls="shell-command-listbox"
            aria-activedescendant={activeId} value={query}
            oninput={(event) => search(event.currentTarget.value)}
          />
          {#if query}
            <button type="button" class="palette-btn palette-clear" aria-label="Clear" title="Clear search"
              onmousedown={(event) => event.preventDefault()} onclick={clearQuery}>
              <UtilityIcon name="xmark" size={15} />
            </button>
          {/if}
        </div>
        <button type="button" class="palette-btn" onclick={onClose}>Close</button>
      </div>
      <ul id="shell-command-listbox" bind:this={listEl} {@attach watchSize}
        class="palette-list" role="listbox" aria-label="Commands" hidden={!results.length}>
        {#each results as item, i (item.id)}
          <li role="presentation">
            <button type="button" role="option" tabindex="-1" id={`cmd-opt-${item.id}`}
              class="palette-item" aria-selected={i === selected}
              onpointermove={(event) => {
                if (event.pointerType === "mouse" && (event.movementX || event.movementY)) index = i;
              }}
              onclick={() => runCommand(item)}>
              <span class="palette-icon" aria-hidden="true">
                {#if item.app}
                  <AppSquircleIcon app={item.app} {chrome} radius={chrome === "android" ? "50%" : "23%"} />
                {:else if item.id === "refresh-monitor"}
                  <UtilityIcon name="refresh" size={20} />
                {:else if item.id === "sign-out"}
                  <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8"
                    stroke-linecap="round" stroke-linejoin="round" fill="none">
                    <path d="M10 4H4v16h6M10 12h11m-4-4 4 4-4 4" />
                  </svg>
                {:else}
                  <svg width="21" height="21" viewBox="0 0 24 24">
                    <use href={`#g-${symbols[item.id] ?? "grid"}`} />
                  </svg>
                {/if}
              </span>
              <span class="palette-label">{item.label}</span>
              {#if item.shortcut}<kbd>{item.shortcut}</kbd>{/if}
              <span class="palette-category">{item.category}</span>
            </button>
          </li>
        {/each}
      </ul>
      {#if !results.length}
        <div class="palette-empty">
          <p role="status">No matching commands</p>
          {#if query}<button type="button" onclick={clearQuery}>Reset search</button>{/if}
        </div>
      {:else}
        <div class="palette-footer">
          <span role="status">{results.length} {results.length === 1 ? "command" : "commands"}</span>
          <span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span>
          <span><kbd>Enter</kbd> Run</span>
          <span><kbd>Esc</kbd> Close</span>
        </div>
      {/if}
    </div>
  </div>
{/if}
