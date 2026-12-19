<script lang="ts">
  import { onDestroy } from "svelte";
  import UtilityIcon from "../shell/UtilityIcon.svelte";
  import { ApiError } from "../host-api.ts";
  import type { IntegrationConnectionSummary, StoredSecretField } from "./integrations-schema.ts";
  import { revealStoredField } from "./integrations-workspace-api.ts";

  let { row, field }: { row: IntegrationConnectionSummary; field: StoredSecretField } = $props();
  let root: HTMLDivElement;
  let visible = $state("");
  let pending = $state(false);
  let status = $state("");
  let action = $derived(`${visible ? "Hide" : "Show"} ${field.label} for ${row.label}`);
  let copyLabel = $derived(`Copy ${field.label} for ${row.label}`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: AbortController | undefined;
  let observer: MutationObserver | undefined;

  function clear() {
    current?.abort();
    current = undefined;
    observer?.disconnect();
    clearTimeout(timer);
    visible = "";
    status = "";
    pending = false;
  }

  onDestroy(clear);

  function unavailable() {
    return document.hidden || !root?.isConnected || Boolean(root.closest("[inert], [hidden], .signed-out"));
  }

  async function access(copy: boolean) {
    if (pending || unavailable()) return;
    const hide = !copy && visible;
    clear();
    if (hide) return;
    const request = current = new AbortController();
    const { signal } = request;
    pending = true;
    status = copy ? "Copying…" : "Loading…";
    observer = new MutationObserver(() => { if (unavailable()) clear(); });
    for (const ancestor of [root.closest(".workspace"), root.closest("[data-win-id]")]) {
      if (ancestor) observer.observe(ancestor, { attributes: true, attributeFilter: ["inert", "hidden", "class"] });
    }

    async function read() {
      const value = await revealStoredField(row, field.key, signal);
      if (unavailable()) clear();
      signal.throwIfAborted();
      return value;
    }

    try {
      if (!copy) {
        visible = await read();
        status = "Access logged. Hides in 30 seconds.";
        timer = setTimeout(clear, 30_000);
      } else {
        const clipboard = navigator.clipboard;
        if (clipboard?.write && typeof ClipboardItem !== "undefined") {
          // Safari requires the clipboard write to start in the click handler.
          const item = read().then(text => new Blob([text], { type: "text/plain" }));
          void item.catch(() => {}); // The browser may reject the write before reading the item.
          await clipboard.write([new ClipboardItem({ "text/plain": item })]);
        } else if (clipboard?.writeText) {
          await clipboard.writeText(await read());
        } else {
          throw new Error("Clipboard unavailable");
        }
        if (signal.aborted) return;
        status = "Copied. Access logged.";
        timer = setTimeout(clear, 3000);
      }
    } catch (error) {
      if (signal.aborted) return;
      clear();
      status = error instanceof ApiError ? error.message
        : copy ? "Copy failed. Check clipboard permissions or show the field to copy manually."
        : "Could not show this field. Refresh the connection and retry.";
    } finally {
      if (request === current) pending = false;
    }
  }
</script>

<svelte:document onvisibilitychange={() => { if (document.hidden) clear(); }} />
<svelte:window onpagehide={clear} onblur={clear} onkeydown={event => { if (event.key === "Escape") clear(); }} />

<div class="saved-field" bind:this={root}>
  <div class="field-value">
    <span>{field.label}</span>
    {#if visible}
      <code dir="ltr" translate="no">{visible}</code>
    {:else}
      <code aria-hidden="true">••••••••</code>
    {/if}
  </div>
  <div class="controls">
    <button type="button" title={action} aria-label={action} aria-pressed={Boolean(visible)}
      aria-disabled={pending} onclick={() => void access(false)}>
      <UtilityIcon name={visible ? "eye-off" : "eye"} />
    </button>
    <button type="button" title={copyLabel} aria-label={copyLabel}
      aria-disabled={pending} onclick={() => void access(true)}>
      <UtilityIcon name="copy" />
    </button>
  </div>
  <span class="response" role="status">{status}</span>
</div>

<style>
  .saved-field {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    column-gap: 0.5rem;
    min-width: 0;
    padding-block: 0.25rem;
  }
  .field-value { display: grid; flex: 1 1 7rem; min-width: 0; gap: 0.125rem; overflow-wrap: anywhere; }
  .field-value span, .response { color: var(--muted); font-size: 0.75rem; }
  code { color: var(--text); font: 0.8125rem/1.4 var(--font-mono); white-space: pre-wrap; user-select: all; }
  code[aria-hidden] { user-select: none; }
  .controls { display: flex; gap: 0.25rem; }
  button {
    display: grid;
    place-items: center;
    width: max(44px, var(--ui-control-height));
    height: max(44px, var(--ui-control-height));
    padding: 0;
    border: 1px solid var(--sep);
    border-radius: 0.5rem;
    color: var(--text);
    background: var(--panel-solid);
    cursor: pointer;
  }
  button:hover, button[aria-pressed="true"] { background: var(--fill); border-color: var(--accent); }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button[aria-disabled="true"] { cursor: progress; opacity: 0.65; }
  .response { flex-basis: 100%; overflow-wrap: anywhere; }
</style>
