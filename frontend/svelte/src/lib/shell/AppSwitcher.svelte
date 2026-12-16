<script lang="ts">
  import { tick } from "svelte";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import { nextIndex, recentApps } from "./desktop-actions.ts";
  import type { ChromeProfile } from "./chrome-profile.ts";
  import type { WindowState } from "./window-store.ts";

  let { windows, focused, chrome, open, onOpen, onClose, onSelect }: {
    windows: readonly WindowState[];
    focused: string | null;
    chrome: ChromeProfile;
    open: boolean;
    onOpen: () => void;
    onClose: () => void;
    onSelect: (id: string) => void;
  } = $props();

  let apps = $derived(recentApps(windows, focused));
  let selected = $state(0);
  let modifier: "Meta" | "Control" | null = null;
  let dialog = $state<HTMLDialogElement>();

  function cancel() {
    modifier = null;
    selected = 0;
    if (open) onClose();
  }

  function choose(index: number) {
    const app = apps[index];
    cancel();
    if (app) onSelect(app.id);
  }

  function move(backwards: boolean) {
    selected = nextIndex(selected, backwards, apps.length);
    void tick().then(() => dialog?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus());
  }

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey) return;
    // Browsers may reserve Ctrl+Tab. The palette and Ctrl+` work without it.
    if ((event.metaKey || event.ctrlKey) && (event.key === "Tab" || event.code === "Backquote")) {
      if (apps.length < 2 || (!open && document.querySelector('dialog[open], [aria-modal="true"]'))) return;
      event.preventDefault();
      modifier = event.metaKey ? "Meta" : "Control";
      if (!open) onOpen();
      move(event.shiftKey);
    } else if (open) {
      if (event.key === "Escape") cancel();
      else if (event.key === "ArrowRight" || event.key === "ArrowLeft" || event.key === "Tab") {
        event.preventDefault();
        move(event.key === "ArrowLeft" || (event.key === "Tab" && event.shiftKey));
      }
    }
  }

  function keyup(event: KeyboardEvent) {
    if (open && event.key === modifier) choose(selected);
  }

  function mount(node: HTMLDialogElement) {
    node.showModal();
    node.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
    return () => node.close();
  }
</script>

<svelte:window onkeydown={keydown} onkeyup={keyup} onblur={cancel} />
{#if open}
  <dialog bind:this={dialog} {@attach mount} class:windows={chrome === "windows"} aria-label="Switch apps"
    oncancel={cancel} onclick={(e) => { if (e.target === dialog) cancel(); }}>
    <div class="items">
      {#each apps as app, index (app.app)}
        <button type="button" class:active={index === selected} tabindex={index === selected ? 0 : -1}
          onclick={() => choose(index)} title={app.title} aria-label={app.minimized ? app.title + ", minimized" : app.title}>
          <span class="icon"><AppSquircleIcon app={app.app} {chrome} radius="22%" /></span>
          <span class="label">{app.title}</span>
          {#if app.minimized}<span class="minimized" aria-hidden="true"></span>{/if}
        </button>
      {/each}
    </div>
  </dialog>
{/if}

<style>
  dialog {
    margin: auto; max-width: min(92vw, 58rem); padding: 0; border-radius: 24px;
    border: 1px solid var(--border); background: var(--panel); color: var(--text);
    box-shadow: 0 16px 56px #0004;
  }
  dialog::backdrop { background: #0002; }
  .items { display: flex; gap: 4px; padding: 12px; overflow-x: auto; }
  button {
    display: grid; justify-items: center; align-content: center; position: relative;
    gap: 8px; flex: 0 0 102px; width: 102px; padding: 12px 6px; color: inherit; border-radius: 16px;
    background: transparent; border: 0; cursor: pointer; scroll-margin: 12px;
  }
  button:hover { background: var(--surface); }
  button.active { background: color-mix(in srgb, var(--accent) 14%, var(--panel)); outline: 2px solid var(--accent); }
  .icon { width: 54px; height: 54px; }
  .label { max-width: 90px; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; font-size: 12px; }
  .minimized { height: 3px; width: 14px; position: absolute; bottom: 5px; background: currentColor; border-radius: 2px; }
  .windows { border-radius: 12px; }
  .windows button { border-radius: 6px; }
</style>
