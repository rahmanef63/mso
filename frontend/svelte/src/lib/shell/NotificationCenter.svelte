<script lang="ts">
  import { tick } from "svelte";
  import type { NotificationItem, NotificationStore } from "./notifications-store.ts";
  import ServerConnectionStatus from "./ServerConnectionStatus.svelte";
  import UtilityIcon from "./UtilityIcon.svelte";

  let {
    store,
    demo,
    onClose,
    returnFocus = null,
  }: {
    store: NotificationStore;
    demo: boolean;
    onClose: () => void;
    returnFocus?: HTMLElement | null;
  } = $props();

  const id = $props.id();
  const timestamp = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const toneLabel = { info: "Information", ok: "Success", warn: "Warning", error: "Error" };

  let history = $state.raw<readonly NotificationItem[]>([]);
  let dialog = $state<HTMLDialogElement>();
  let closeButton = $state<HTMLButtonElement>();
  let pointerStartedOnBackdrop = false;

  $effect(() => store.subscribeHistory((next) => { history = next; }));

  function openDialog(element: HTMLDialogElement) {
    const previouslyFocused = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      const target = returnFocus?.isConnected ? returnFocus : previouslyFocused;
      if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
    };
  }

  function close() {
    dialog?.close();
    onClose();
  }

  function handleCancel(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== "Tab" || !dialog) return;
    const buttons = dialog.querySelectorAll<HTMLButtonElement>("button");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleBackdropDown(event: PointerEvent) {
    pointerStartedOnBackdrop = event.target === dialog;
  }

  function handleBackdropUp(event: PointerEvent) {
    if (pointerStartedOnBackdrop && event.target === dialog) close();
    pointerStartedOnBackdrop = false;
  }

  async function dismiss(itemId: string, index: number) {
    store.dismissHistory(itemId);
    await tick();
    const remaining = dialog?.querySelectorAll<HTMLButtonElement>("[data-dismiss-notification]");
    const target = remaining?.[Math.min(index, remaining.length - 1)] ?? closeButton;
    target?.focus();
  }

  async function clearHistory() {
    store.clear();
    await tick();
    closeButton?.focus();
  }
</script>

<dialog
  bind:this={dialog}
  {@attach openDialog}
  aria-labelledby={`${id}-title`}
  oncancel={handleCancel}
  onkeydown={handleKeydown}
  onpointerdown={handleBackdropDown}
  onpointerup={handleBackdropUp}
>
  <div class="panel">
    <header class="panel-header">
      <div class="panel-title">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><use href="#g-bell" /></svg>
        <h2 id={`${id}-title`}>Notifications</h2>
      </div>
      <button
        bind:this={closeButton}
        class="icon-button"
        type="button"
        aria-label="Close notifications"
        title="Close notifications"
        onclick={close}
      ><UtilityIcon name="xmark" size={16} /></button>
    </header>

    <div class="panel-body">
      <ServerConnectionStatus {demo} />

      <section class="history" aria-labelledby={`${id}-history`}>
        <div class="history-heading">
          <h3 id={`${id}-history`}>This session</h3>
          {#if history.length > 0}
            <button class="clear-button" type="button" onclick={clearHistory}>Clear all</button>
          {/if}
        </div>

        {#if history.length === 0}
          <p class="empty">No notifications yet.</p>
        {:else}
          <ol role="list">
            {#each history as item, index (item.id)}
              <li data-tone={item.tone}>
                <div class="notification-copy">
                  <strong><span class="visually-hidden">{toneLabel[item.tone]}.</span>{" "}{item.title}</strong>
                  {#if item.detail}<p>{item.detail}</p>{/if}
                  <time datetime={new Date(item.createdAt).toISOString()}>{timestamp.format(item.createdAt)}</time>
                </div>
                <button
                  class="icon-button"
                  type="button"
                  aria-label={`Dismiss ${item.title}`}
                  title="Dismiss notification"
                  data-dismiss-notification
                  onclick={() => dismiss(item.id, index)}
                ><UtilityIcon name="xmark" size={14} /></button>
              </li>
            {/each}
          </ol>
        {/if}
      </section>
    </div>
  </div>
</dialog>

<style>
  dialog {
    --edge-top: max(3rem, calc(env(safe-area-inset-top, 0px) + 0.75rem));
    --edge-bottom: max(0.75rem, env(safe-area-inset-bottom, 0px));
    --edge-left: max(0.75rem, env(safe-area-inset-left, 0px));
    --edge-right: max(0.75rem, env(safe-area-inset-right, 0px));
    position: fixed;
    inset: var(--edge-top) var(--edge-right) auto auto;
    box-sizing: border-box;
    inline-size: min(25rem, calc(100% - var(--edge-left) - var(--edge-right)));
    max-inline-size: none;
    max-block-size: none;
    margin: 0;
    padding: 0;
    overflow: hidden;
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: 1rem;
    box-shadow: var(--shadow-pop);
    color: var(--text);
  }

  dialog::backdrop { background: rgb(0 0 0 / 0.24); }

  .panel {
    display: flex;
    flex-direction: column;
    max-block-size: min(36rem, calc(100dvh - var(--edge-top) - var(--edge-bottom) - 2px));
  }

  .panel-header,
  .panel-title,
  .history-heading {
    display: flex;
    align-items: center;
    gap: 0.625rem;
  }

  .panel-header {
    justify-content: space-between;
    padding: 0.375rem 0.625rem 0.375rem 1rem;
    border-block-end: 1px solid var(--border);
  }

  .panel-title svg { flex: none; color: var(--muted); }

  h2, h3 { margin: 0; overflow-wrap: anywhere; }
  h2 { font-size: 1.0625rem; font-weight: 650; }

  button {
    flex: none;
    min-block-size: 2.25rem;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: var(--muted);
    cursor: pointer;
  }

  button:hover { background: var(--fill); color: var(--text); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

  .icon-button {
    display: grid;
    place-items: center;
    inline-size: 2.25rem;
    padding: 0;
  }

  .panel-body {
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .history { padding: 0.375rem 0.625rem 0.75rem 1rem; }

  .history-heading {
    justify-content: space-between;
    min-block-size: 2.25rem;
    flex-wrap: wrap;
  }

  h3 { color: var(--muted); font-size: 0.8125rem; font-weight: 650; }

  .clear-button {
    padding: 0.25rem 0.625rem;
    font-size: 0.8125rem;
    font-weight: 600;
  }

  .empty {
    margin: 0;
    padding: 0.875rem 0 1.25rem;
    color: var(--muted);
    font-size: 0.875rem;
  }

  ol { margin: 0; padding: 0; list-style: none; }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.375rem;
    align-items: start;
    padding-block: 0.5rem;
    border-block-start: 1px solid var(--border);
  }

  .notification-copy {
    border-inline-start: 2px solid var(--border);
    margin-block: 0.25rem;
    padding-inline-start: 0.625rem;
    font-size: 0.875rem;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  li[data-tone="ok"] .notification-copy { border-inline-start-color: var(--ok); }
  li[data-tone="warn"] .notification-copy { border-inline-start-color: var(--warn); }
  li[data-tone="error"] .notification-copy { border-inline-start-color: var(--danger); }

  .notification-copy p { margin: 0.125rem 0 0; }

  time {
    display: block;
    margin-block-start: 0.25rem;
    color: var(--muted);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }

  .visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  @media (pointer: coarse), (max-width: 640px) {
    button { min-block-size: max(44px, var(--ui-control-height)); }
    .icon-button { inline-size: max(44px, var(--ui-control-height)); }
  }

  @media (max-width: 640px) {
    dialog {
      inset: auto var(--edge-right) var(--edge-bottom) var(--edge-left);
      inline-size: auto;
      border-radius: 1.25rem;
    }
  }

  :global(:root[data-high-contrast="true"]) dialog { border-color: var(--muted); }
</style>
