<script lang="ts">
  import AppSquircleIcon from "../shell/AppSquircleIcon.svelte";
  import type { ChromeProfile } from "../shell/chrome-profile.ts";
  import type { StoreApp } from "./store-app-model.ts";

  let { card, chrome, status, action, href, onAction, onDetails }: {
    card: StoreApp;
    chrome: ChromeProfile;
    status: string;
    action?: string;
    href?: string;
    onAction: () => void;
    onDetails: () => void;
  } = $props();

  const brandId = $derived(card.kind === "managed"
    ? ({ hermes: "agent-group", openclaw: "apps" }[card.id as "hermes" | "openclaw"] ?? card.id)
    : "store-connected");
</script>

<li data-kind={card.kind}>
  <button type="button" class="card-hit" onclick={onDetails} aria-label={`${card.title} ${card.summary} ${card.kindLabel}${status ? " · " + status : ""}, details`}>
    <span class="icon">
      {#if card.kind === "managed" && card.id === "orca"}
        <img src="/brand/official/orca.webp" alt="" width="44" height="44" />
      {:else}
        <AppSquircleIcon app={brandId} {chrome} radius="var(--store-icon-radius)" />
      {/if}
    </span>
    <span class="card-body">
      <strong>{card.title}</strong>
      <span class="summary">{card.summary}</span>
      <small>{card.kindLabel}{status ? ` · ${status}` : ""}</small>
    </span>
  </button>
  {#if action}
    {#if href}
      <a class="action" {href} target="_blank" rel="noopener noreferrer" aria-label={`${action} ${card.title} in a new tab`}>{action}</a>
    {:else}
      <button type="button" class="action" onclick={onAction} aria-label={`${action} ${card.title}`}>{action}</button>
    {/if}
  {/if}
</li>

<style>
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0.5rem; min-width: 0; }
  .card-hit {
    display: grid; grid-template-columns: var(--store-icon-size) minmax(0, 1fr); align-items: center;
    gap: var(--store-row-gap, 0.75rem); min-width: 0; min-height: var(--ui-control-height); width: 100%;
    text-align: start; padding: var(--store-row-padding) 0.375rem var(--store-row-padding) 0;
    border: 0; border-radius: var(--ui-control-radius); background: transparent; color: var(--text);
  }
  .card-hit:hover { background: var(--fill); }
  .icon { display: grid; inline-size: var(--store-icon-size); block-size: var(--store-icon-size); }
  .icon > img { inline-size: 100%; block-size: 100%; object-fit: contain; border-radius: var(--store-icon-radius); }
  .card-body { display: grid; gap: 0.125rem; min-width: 0; overflow-wrap: anywhere; }
  strong { font-size: 1rem; line-height: 1.25; }
  .summary { color: var(--muted); font-size: 0.875em; line-height: 1.4; }
  small { color: var(--muted); font-size: 0.75em; line-height: 1.4; }
  .action {
    min-width: var(--store-action-width, 4.25rem); min-height: var(--ui-control-height);
    display: inline-flex; justify-content: center; align-items: center; text-align: center;
    padding: 0 0.675rem; border: 1px solid var(--store-action-border, transparent);
    border-radius: var(--store-action-radius); background: var(--store-action-bg); color: var(--store-action-text);
    text-decoration: none; font-weight: 650; font-size: 0.8em;
  }
  .action:hover { border-color: var(--feature-action); }
  .card-hit, .action { transition: background-color var(--dur-fast) var(--ease-standard); }
  .card-hit:focus-visible, .action:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
