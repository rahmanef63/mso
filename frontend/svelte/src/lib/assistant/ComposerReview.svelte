<script lang="ts">
  import { onMount } from "svelte";
  import type { ComposerRecipient } from "./composer";

  let { recipient, text, attached, onCancel, onConfirm }: {
    recipient: ComposerRecipient;
    text: string;
    attached: boolean;
    onCancel: () => void;
    onConfirm: () => void;
  } = $props();

  const id = $props.id();
  const actions = { peer: "Send to peer", agent: "Run agent", owner: "Save note", alfa: "Send to Alfa" };
  let dialog: HTMLDialogElement;
  onMount(() => {
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  });
</script>

<dialog class="feature-dialog" bind:this={dialog} aria-labelledby={id} oncancel={onCancel}>
  <h3 {id}>{actions[recipient.kind]}?</h3>
  <strong>{recipient.label}</strong>
  {#if recipient.kind === "peer" || recipient.kind === "agent"}
    <span>{recipient.id}{recipient.revision ? ` · revision ${recipient.revision}` : ""}</span>
    {#if recipient.scope}<span>Scope {recipient.scope}</span>{/if}
    {#if recipient.model}<span>Model {recipient.model}</span>{/if}
    <p>{recipient.kind === "peer"
      ? "Allow this peer to receive and process this request once."
      : "Run this request once with the agent’s configured tools and permissions."}</p>
  {/if}
  {#if attached}
    <p>The complete file text will be included in this message. Check it for private details.</p>
  {/if}
  <textarea readonly rows="6" aria-label="Message preview" value={text}></textarea>
  <div class="review-actions">
    <button type="button" onclick={onCancel}>Cancel</button>
    <button type="button" class="primary" onclick={onConfirm}>{actions[recipient.kind]}</button>
  </div>
</dialog>

<style>
  dialog {
    max-width: min(32rem, calc(100vw - 2rem));
    width: 100%;
    max-height: 90dvh;
    overflow-y: auto;
    overflow-wrap: anywhere;
    padding: var(--feature-gap);
    color: var(--text);
    background: var(--panel-solid);
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    box-shadow: var(--shadow-pop);
  }
  dialog::backdrop { background: var(--glass-shadow); }
  dialog[open] { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.625rem; }
  p, textarea { margin: 0; }
  span { color: var(--muted); font-size: var(--feature-command-type); }
  textarea {
    resize: none;
    border: var(--feature-rule);
    color: var(--text);
    background: var(--fill);
    padding: var(--feature-gap);
    border-radius: var(--ui-control-radius);
    max-height: min(32dvh, 16rem);
    overflow: auto;
    white-space: pre-wrap;
    font: inherit;
  }
  .review-actions { display: flex; flex-wrap: wrap; gap: var(--feature-gap); justify-content: end; }
  button { border-radius: var(--ui-control-radius); }
</style>
