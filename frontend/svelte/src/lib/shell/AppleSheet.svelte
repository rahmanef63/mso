<script lang="ts">
  import "./AppleSheet.css";
  import { tick, type Snippet } from "svelte";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";

  export type AppleSheetAction = {
    id: string;
    label: string;
    icon?: string;
    danger?: boolean;
    onSelect: () => void;
  };

  export type AppleSheetShareApp = {
    id: string;
    label: string;
    app: string;
    onSelect: () => void;
  };

  let {
    open,
    kind,
    title,
    isMobile = false,
    actions = [],
    shareApps = [],
    children,
    onClose,
  }: {
    open: boolean;
    kind: "share" | "actions" | "form";
    title: string;
    isMobile?: boolean;
    actions?: ReadonlyArray<AppleSheetAction>;
    shareApps?: ReadonlyArray<AppleSheetShareApp>;
    children?: Snippet;
    onClose: () => void;
  } = $props();

  let dialogEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (!open) return;
    void tick().then(() => {
      dialogEl?.focus();
    });
  });

  function handleWindowKeydown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  function handleBackdropClick(event: MouseEvent) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  function iconHref(icon?: string): string | null {
    if (!icon) return null;
    if (icon.startsWith("g-")) return `#${icon}`;
    if (/^[a-z0-9-]+$/i.test(icon)) return `#g-${icon.toLowerCase()}`;
    return null;
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if open}
  <!-- Two rules, two comments: Svelte 5 applies one directive per comment, and stacking
       them on one line silently ignored the second. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="aos-sheet-backdrop"
    class:is-mobile={isMobile}
    onclick={handleBackdropClick}
  >
    <div
      bind:this={dialogEl}
      class="aos-sheet-stack"
      class:is-mobile={isMobile}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabindex="-1"
      data-sheet-kind={kind}
    >
      <div class="aos-sheet-card">
        {#if isMobile}
          <div class="aos-sheet-grabber-wrap" aria-hidden="true">
            <span class="aos-sheet-grabber"></span>
          </div>
        {/if}

        <header class="aos-sheet-head">
          <h2 class="aos-sheet-title">{title}</h2>
          {#if !isMobile}
            <button
              type="button"
              class="aos-sheet-close"
              aria-label="Close"
              onclick={onClose}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
                <use href="#g-xmark" />
              </svg>
            </button>
          {/if}
        </header>

        {#if kind === "share" && shareApps.length > 0}
          <div class="aos-sheet-share-grid">
            {#each shareApps as entry (entry.id)}
              <button
                type="button"
                class="aos-sheet-share-item"
                onclick={() => entry.onSelect()}
              >
                <span class="aos-sheet-share-icon">
                  <AppSquircleIcon app={entry.app} />
                </span>
                <span class="aos-sheet-share-label">{entry.label}</span>
              </button>
            {/each}
          </div>
        {/if}

        {#if kind === "form" && children}
          <div class="aos-sheet-form">
            {@render children()}
          </div>
        {/if}

        {#if actions.length > 0}
          <div class="aos-sheet-actions" class:has-top-sep={kind === "share" && shareApps.length > 0}>
            {#each actions as action (action.id)}
              {@const href = iconHref(action.icon)}
              <button
                type="button"
                class="aos-sheet-action"
                class:is-danger={action.danger}
                onclick={() => action.onSelect()}
              >
                <span class="aos-sheet-action-label">{action.label}</span>
                {#if href}
                  <svg class="aos-sheet-action-ico" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
                    <use {href} />
                  </svg>
                {/if}
              </button>
            {/each}
          </div>
        {/if}

        {#if !isMobile && kind !== "form"}
          <footer class="aos-sheet-footer">
            <button type="button" class="aos-sheet-done" onclick={onClose}>
              Cancel
            </button>
          </footer>
        {/if}
      </div>

      {#if isMobile}
        <button type="button" class="aos-sheet-cancel-card" onclick={onClose}>
          Cancel
        </button>
      {/if}
    </div>
  </div>
{/if}

