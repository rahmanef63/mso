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

<dialog class="feature-dialog folder-dialog" bind:this={dialog} aria-labelledby={`${uid}-new-title`}
  aria-describedby={`${uid}-location`} oncancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}>
  <form onsubmit={onSubmit} aria-busy={busy}>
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

  :global(.is-finder) dialog.folder-dialog,
  :global(.is-ios-files) dialog.folder-dialog {
    --folder-inset: clamp(1rem, 5vw, 2rem);
    width: min(30rem, calc(100dvw - 2rem));
    padding: var(--folder-inset);
  }
  :global(:is(.is-finder, .is-ios-files)) .folder-dialog {
    & header { gap: .75rem; }
    & h3 { font-size: 1.4375rem; line-height: 1.22; margin: 0; }
    & svg { width: 2rem; height: 2rem; }
    & label { font-weight: 600; }
    & input { min-height: 3rem; font-size: max(1rem, var(--feature-type)); }
    & code { margin-block: .25rem; }
    & footer { gap: .75rem; margin-top: 1.25rem; }
    & button { min-height: 3rem; flex: 1 1 7rem; }
  }
</style>
