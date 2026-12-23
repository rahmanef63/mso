<script lang="ts">
  import { tick } from "svelte";
  import { matchRecipients, recipientKey, recipientKinds, type ComposerRecipient } from "./composer";

  let {
    recipients, value, query, textareaEl, listId, disabled, onChoose,
    open = $bindable(false), activeId = $bindable(),
  }: {
    recipients: readonly ComposerRecipient[];
    value: string;
    query: string;
    textareaEl?: HTMLTextAreaElement;
    listId: string;
    disabled: boolean;
    onChoose: (recipient: ComposerRecipient) => void;
    open: boolean;
    activeId?: string;
  } = $props();

  let root: HTMLDivElement;
  let highlighted = $state("");
  let available = $derived(matchRecipients(recipients, query));
  let enabled = $derived(available.filter((entry) => !entry.disabledReason));
  let active = $derived(enabled.find((entry) => recipientKey(entry) === highlighted) ?? enabled[0]);
  let current = $derived(recipients.find((entry) => recipientKey(entry) === value));

  $effect(() => {
    activeId = open && active ? `${listId}-${available.indexOf(active)}` : undefined;
    if (!open) highlighted = "";
  });

  function dismiss(event: Event) {
    if (open && !root.contains(event.target as Node) && event.target !== textareaEl) open = false;
  }

  function choose(entry?: ComposerRecipient) {
    if (!entry || entry.disabledReason || disabled) return;
    open = false;
    onChoose(entry);
  }

  export function navigate(event: KeyboardEvent) {
    if (!open || event.shiftKey || !["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key)) return false;
    event.stopPropagation();
    event.preventDefault();
    if (event.key === "Escape") open = false;
    else if (event.key === "Enter") choose(active);
    else if (active) {
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = (enabled.indexOf(active) + delta + enabled.length) % enabled.length;
      highlighted = recipientKey(enabled[next]);
      void tick().then(() => {
        if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
      });
    }
    return true;
  }
</script>

<svelte:window onpointerdown={dismiss} onfocusin={dismiss} />
<div class="recipient-menu" bind:this={root}>
  <button type="button" class="choose-recipient" {disabled} aria-expanded={open}
    aria-haspopup="listbox" aria-controls={open ? listId : undefined}
    aria-label={`Choose recipient, current ${current?.label ?? "unavailable"}`} title="Choose recipient"
    onclick={() => { open = !open; textareaEl?.focus({ preventScroll: true }); }}>@</button>
  {#if open}
    <div id={listId} class="recipients" role="listbox" aria-label="Message recipients">
      {#each available as item, index (recipientKey(item))}
        {@const note = item.disabledReason || recipientKinds[item.kind]}
        <button type="button" role="option" tabindex="-1" id={`${listId}-${index}`}
          aria-selected={active === item} aria-disabled={!!item.disabledReason}
          onmousedown={(event) => event.preventDefault()} onclick={() => choose(item)}>
          <svg width="18" height="18" aria-hidden="true">
            <use href={item.kind === "owner" ? "#g-compose" : item.kind === "peer" ? "#g-globe" : "#g-people"} />
          </svg>
          <span>{item.label}</span><small>{note}</small>
        </button>
      {:else}
        <div role="option" aria-disabled="true" aria-selected="false">No matching recipient</div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .recipient-menu { display: flex; flex: none; }
  .choose-recipient {
    align-self: center;
    width: var(--composer-target);
    padding: 0;
    background: transparent;
    color: var(--muted);
    border-radius: 50%;
    font-size: 1.25em;
    line-height: 1;
  }
  .choose-recipient:is(:hover, [aria-expanded="true"]) { background: var(--fill); color: var(--text); }
  .recipients {
    position: absolute;
    z-index: 3;
    inset-inline-start: 0;
    bottom: calc(100% + 0.5rem);
    width: min(100%, 24rem);
    max-height: clamp(4.5rem, 40cqh, 19rem);
    padding: 0.375rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    background: var(--panel-solid);
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    box-shadow: var(--shadow-pop);
  }
  .recipients [role="option"] {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: max(2.5rem, var(--ui-control-height));
    gap: 0.625rem;
    padding: 0.5rem;
    border-radius: var(--ui-control-radius);
    background: transparent;
    text-align: start;
    overflow-wrap: anywhere;
  }
  .recipients svg { flex: none; }
  .recipients small { margin-inline-start: auto; text-align: end; color: var(--muted); }
  .recipients [aria-disabled="true"] { color: var(--muted); cursor: default; }
  .recipients button:is(:hover, [aria-selected="true"]):not([aria-disabled="true"]) { background: var(--fill); }
  .recipients [aria-selected="true"] span { font-weight: 600; text-decoration: underline; }
</style>
