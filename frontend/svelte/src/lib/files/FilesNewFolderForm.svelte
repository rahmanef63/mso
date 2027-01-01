<script lang="ts">
  import { onMount } from "svelte";
  let {
    uid, busy, path, error, name = $bindable(""), inputEl = $bindable(undefined),
    onSubmit, onCancel, onClearError,
  }: {
    uid: string;
    busy: boolean;
    path: string;
    error: string | null;
    name: string;
    inputEl: HTMLInputElement | undefined;
    onSubmit: (event: SubmitEvent) => void;
    onCancel: () => void;
    onClearError: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let expanded = $state(false);
  let drag: { id: number; y: number } | undefined;
  let consumed = false;

  function startDrag(event: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (!event.isPrimary || event.button !== 0) return;
    consumed = false;
    drag = { id: event.pointerId, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function endDrag(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    const delta = event.clientY - drag.y;
    drag = undefined;
    if (Math.abs(delta) < 18) return;
    consumed = true;
    // Changing height must never discard a draft, even on a long downward swipe.
    expanded = delta < 0;
  }

  onMount(() => {
    const trigger = document.activeElement;
    dialog.showModal();
    inputEl?.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  });
</script>

<dialog class="feature-dialog folder-dialog" class:expanded bind:this={dialog} aria-labelledby={`${uid}-new-title`}
  aria-describedby={`${uid}-location`} oncancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}>
  <form onsubmit={onSubmit} aria-busy={busy}>
    <button type="button" class="sheet-grip" aria-label={expanded ? "Collapse sheet" : "Expand sheet"}
      aria-expanded={expanded} onpointerdown={startDrag} onpointerup={endDrag}
      onpointercancel={() => { drag = undefined; }}
      onclick={(event) => { if (!consumed || !event.detail) expanded = !expanded; consumed = false; }}>
    </button>
    <header>
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
      <h3 id={`${uid}-new-title`}>New folder</h3>
    </header>
    <code id={`${uid}-location`}>{path}</code>
    <label for={`${uid}-new-folder`}>Folder name</label>
    <input id={`${uid}-new-folder`} type="text" bind:value={name} bind:this={inputEl}
      aria-invalid={Boolean(error)} aria-describedby={error ? `${uid}-invalid` : undefined}
      autocomplete="off" spellcheck="false" autocapitalize="off" readonly={busy}
      oninput={() => { if (error) onClearError(); }} />
    {#if error}<p role="alert" id={`${uid}-invalid`}>{error}</p>{/if}
    <footer>
      <button type="button" disabled={busy} onclick={onCancel}>Cancel</button>
      <button type="submit" class="primary" disabled={busy}>{busy ? "Creating…" : "Create"}</button>
    </footer>
  </form>
</dialog>

<style>
  dialog.feature-dialog {
    width: min(23rem, calc(100vw - 2rem));
    overflow: auto;
  }
  form { display: grid; grid-template-columns: minmax(0, 1fr); gap: calc(var(--feature-gap) / 2); }
  header, footer { display: flex; align-items: center; gap: var(--feature-gap); }
  svg { width: 1.5rem; height: 1.5rem; color: var(--accent); }
  code { overflow-wrap: anywhere; color: var(--muted); font-size: .875em; max-height: 20dvh; overflow: auto; }
  label, footer { margin-top: var(--feature-gap); }
  input { min-width: 0; width: 100%; }
  input[aria-invalid=true] { border-color: var(--danger); }
  p { margin: 0; color: var(--danger); overflow-wrap: anywhere; }
  footer { justify-content: end; flex-wrap: wrap; }

  .sheet-grip { display: none; }
  h3 { margin: 0; }
  :global(.is-finder) dialog.folder-dialog {
    width: min(390px, calc(100dvw - 2rem));
    padding: 0;
    & form {
      min-height: min(316px, calc(100dvh - 2rem));
      grid-template-columns: minmax(0, 1fr);
      align-content: start;
      padding: 1.5rem;
      gap: .5rem;
    }
    & h3 { font-size: var(--type-headline); }
    & label { font-weight: 600; }
    & input { min-height: 24px; padding-block: 1px; font-size: var(--type-body); }
    & code { font-size: var(--type-body); }
    & footer { margin-top: 0; min-height: 56px; }
    & button:not(.sheet-grip) {
      min-height: 24px;
      min-width: 5rem;
      padding-block: 1px;
      font-size: var(--type-body);
    }
  }
  /* Small dialog. Keep the text column flexible for large type and long paths. */
  @media (min-width: 430px) {
    :global(.is-finder) dialog.folder-dialog form {
      grid-template-columns: 81px minmax(0, 1fr);
      grid-template-rows: auto auto auto auto 1fr auto;
      column-gap: 24px;
      align-content: stretch;
      padding: 30px 30px 0;
      & header { display: contents; }
      & svg { grid-column: 1; grid-row: 1 / 5; width: 100%; height: 81px; }
      & :is(h3, code, label, input, p) { grid-column: 2; }
      & h3 { margin-top: .75rem; }
      & p { align-self: start; }
      & footer {
        grid-column: 1 / -1;
        grid-row: 6;
        margin-inline: -30px;
        padding-inline: 1rem;
        border-top: var(--feature-rule);
        background: var(--fill);
      }
    }
  }
  :global(.is-ios-files) dialog.folder-dialog {
    width: min(30rem, calc(100dvw - 2rem));
    padding: var(--folder-inset, 1.5rem);
    & header { gap: .75rem; }
    & h3 { font-size: var(--type-title-2); line-height: 1.22; }
    & svg { width: 2rem; height: 2rem; }
    & label { font: 600 var(--type-subhead)/1.4 var(--font-sans); }
    & input { min-height: 52px; font-size: max(1rem, var(--touch-body)); padding-inline: 1rem; }
    & code { font: 400 var(--type-subhead)/1.4 var(--font-sans); }
    & footer { gap: .75rem; margin-top: 1.25rem; }
    & footer button {
      min-height: 52px;
      flex: 1 1 7rem;
      border-radius: var(--touch-group-radius);
      font-size: var(--touch-body);
    }
  }
  :global(.ios-shell[data-device-form^="iphone-"] .is-ios-files) dialog.folder-dialog {
    padding-block-start: 0;
    min-height: min(459px, calc(100dvh - 3rem - env(safe-area-inset-top) - env(safe-area-inset-bottom)));
    &.expanded {
      min-height: calc(100dvh - 62px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
      & form { min-height: calc(100dvh - 96px - env(safe-area-inset-top) - 2 * env(safe-area-inset-bottom)); }
    }
    & form {
      min-height: min(425px, calc(100dvh - 6rem));
      grid-template-rows: auto auto auto auto auto 1fr auto;
      gap: .625rem;
    }
    & footer { grid-row: 7; }
    & .sheet-grip {
      display: grid;
      justify-self: center;
      place-items: start center;
      width: 6rem;
      min-height: var(--touch-target);
      padding: 6px 0 0;
      border: 0;
      background: transparent;
      touch-action: none;
      cursor: ns-resize;
    }
    & .sheet-grip::before {
      content: "";
      width: 58px;
      height: 4px;
      background: var(--muted);
      border-radius: var(--ui-control-radius);
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    :global(.is-ios-files) dialog.folder-dialog { transition: min-height var(--dur-fast) var(--ease-standard); }
  }
</style>
