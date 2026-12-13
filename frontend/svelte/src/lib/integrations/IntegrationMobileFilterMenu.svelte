<script lang="ts">
  import { INTEGRATION_CATEGORIES, type IntegrationCategoryId } from "./integrations-catalog.ts";
  import type { IntegrationsSection } from "./integrations-view-state.ts";

  let {
    mode,
    category,
    active,
    hasComposio,
    onToggleConnectedOnly,
    onSelectCategory,
    onSelectSection,
  }: {
    mode: "apps" | "connected";
    category: IntegrationCategoryId;
    active: boolean;
    hasComposio: boolean;
    onToggleConnectedOnly: () => void;
    onSelectCategory: (next: IntegrationCategoryId) => void;
    onSelectSection: (section: IntegrationsSection) => void;
  } = $props();

  let open = $state(false);
  let categoriesOpen = $state(false);
  let wrapEl = $state<HTMLDivElement | null>(null);
  let triggerEl = $state<HTMLButtonElement | null>(null);

  function close(restoreFocus = false) {
    open = false;
    categoriesOpen = false;
    if (restoreFocus) triggerEl?.focus();
  }

  function toggle() {
    if (open) {
      close(false);
      return;
    }
    open = true;
  }

  $effect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (wrapEl && target instanceof Node && wrapEl.contains(target)) return;
      close(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close(true);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  });
</script>

<div class="int-filter-wrap" bind:this={wrapEl}>
  <button
    bind:this={triggerEl}
    type="button"
    class="int-filter-trigger"
    data-active={active ? "true" : "false"}
    aria-label="Filter connections"
    aria-expanded={open}
    aria-haspopup="dialog"
    onclick={toggle}
  >
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <line x1="4" y1="6" x2="20" y2="6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
      <circle cx="9" cy="6" r="2" stroke="currentColor" stroke-width="1.7" />
      <line x1="4" y1="12" x2="20" y2="12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
      <circle cx="15" cy="12" r="2" stroke="currentColor" stroke-width="1.7" />
      <line x1="4" y1="18" x2="20" y2="18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
      <circle cx="10" cy="18" r="2" stroke="currentColor" stroke-width="1.7" />
    </svg>
  </button>

  {#if open}
    <div class="int-filter-popover" role="dialog" aria-label="Filter connections">
      <button
        type="button"
        class="int-filter-row"
        aria-pressed={mode === "connected"}
        onclick={() => { onToggleConnectedOnly(); close(false); }}
      >
        <span class="int-filter-row-main">
          <span class="int-filter-row-check" aria-hidden="true">
            {#if mode === "connected"}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" focusable="false">
                <path d="m5 12.5 4 4 9-9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            {/if}
          </span>
          <span>Connected only</span>
        </span>
        <span class="int-filter-row-end">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6" />
            <path d="m8.5 12.2 2.4 2.4 4.6-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      <button
        type="button"
        class="int-filter-row"
        aria-expanded={categoriesOpen}
        onclick={() => { categoriesOpen = !categoriesOpen; }}
      >
        <span class="int-filter-row-main">
          <span class="int-filter-row-check" aria-hidden="true">
            {#if categoriesOpen}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" focusable="false">
                <path d="m6 9.5 6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            {:else}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" focusable="false">
                <path d="m9.5 6 6 6-6 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            {/if}
          </span>
          <span>Category</span>
        </span>
        <span class="int-filter-row-end">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
            <path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h3.7l1.8 2h7.5A1.5 1.5 0 0 1 20 9.5v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      {#if categoriesOpen}
        <div class="int-filter-sublist" role="group" aria-label="Filter by category">
          {#each INTEGRATION_CATEGORIES as item (item.id)}
            <button
              type="button"
              class="int-filter-row int-filter-subrow"
              aria-pressed={category === item.id}
              onclick={() => { onSelectCategory(item.id); close(false); }}
            >
              <span class="int-filter-row-main">
                <span class="int-filter-row-check" aria-hidden="true">
                  {#if category === item.id}
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" focusable="false">
                      <path d="m5 12.5 4 4 9-9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  {/if}
                </span>
                <span>{item.label}</span>
              </span>
            </button>
          {/each}
        </div>
      {/if}

      <div class="int-filter-divider" role="separator"></div>

      <button
        type="button"
        class="int-filter-row"
        aria-pressed={mode === "apps"}
        onclick={() => { onSelectSection("apps"); close(false); }}
      >
        <span class="int-filter-row-main">
          <span class="int-filter-row-check" aria-hidden="true">
            {#if mode === "apps"}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" focusable="false">
                <path d="m5 12.5 4 4 9-9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            {/if}
          </span>
          <span>Apps</span>
        </span>
        <span class="int-filter-row-end">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
            <path d="M4 4h6v6H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="M14 4h6v6h-6z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="M4 14h6v6H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="M14 14h6v6h-6z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      <button
        type="button"
        class="int-filter-row"
        aria-pressed={mode === "connected"}
        onclick={() => { onSelectSection("connected"); close(false); }}
      >
        <span class="int-filter-row-main">
          <span class="int-filter-row-check" aria-hidden="true">
            {#if mode === "connected"}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" focusable="false">
                <path d="m5 12.5 4 4 9-9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            {/if}
          </span>
          <span>Connected</span>
        </span>
        <span class="int-filter-row-end">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6" />
            <path d="m8.5 12.2 2.4 2.4 4.6-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      <button
        type="button"
        class="int-filter-row"
        onclick={() => { onSelectSection("transfer"); close(false); }}
      >
        <span class="int-filter-row-main">
          <span class="int-filter-row-check" aria-hidden="true"></span>
          <span>Transfer</span>
        </span>
        <span class="int-filter-row-end">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
            <path d="M4 8h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            <path d="m13 5 3 3-3 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M20 16H8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            <path d="m11 13-3 3 3 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      <button
        type="button"
        class="int-filter-row"
        onclick={() => { onSelectSection("snapshots"); close(false); }}
      >
        <span class="int-filter-row-main">
          <span class="int-filter-row-check" aria-hidden="true"></span>
          <span>Convex snapshots</span>
        </span>
        <span class="int-filter-row-end">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
            <path d="m12 3 8 4.5-8 4.5-8-4.5z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="m4 12 8 4.5 8-4.5" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
            <path d="m4 16.5 8 4.5 8-4.5" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          </svg>
        </span>
      </button>

      {#if hasComposio}
        <button
          type="button"
          class="int-filter-row"
          onclick={() => { onSelectSection("composio"); close(false); }}
        >
          <span class="int-filter-row-main">
            <span class="int-filter-row-check" aria-hidden="true"></span>
            <span>Composio sessions</span>
          </span>
          <span class="int-filter-row-end">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
              <path d="M10.5 13.5a4.5 4.5 0 0 0 6.36 0l2.03-2.03a4.5 4.5 0 0 0-6.36-6.36l-1 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M13.5 10.5a4.5 4.5 0 0 0-6.36 0L5.11 12.53a4.5 4.5 0 0 0 6.36 6.36l1-1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </span>
        </button>
      {/if}
    </div>
  {/if}
</div>
