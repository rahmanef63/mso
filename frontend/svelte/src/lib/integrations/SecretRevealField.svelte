<script lang="ts">
  import { onDestroy } from "svelte";
  import CredentialActions from "./CredentialActions.svelte";
  import { ApiError } from "../host-api.ts";

  // One stored secret, hidden until asked for. Each show or copy is a fresh server read
  // that the server audits; the value is dropped after 30 seconds, on blur, on Escape,
  // and whenever the window is hidden or signed out.
  let { label, owner, read: readValue }: {
    label: string;
    /** What the secret belongs to, for the buttons' accessible names. */
    owner: string;
    read: (signal: AbortSignal) => Promise<string>;
  } = $props();
  let root: HTMLDivElement;
  let visible = $state("");
  let pending = $state(false);
  let status = $state("");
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
      const value = await readValue(signal);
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
    <span>{label}</span>
    {#if visible}
      <code dir="ltr" translate="no">{visible}</code>
    {:else}
      <code aria-hidden="true">••••••••</code>
    {/if}
  </div>
  <CredentialActions label={`${label} for ${owner}`} visible={Boolean(visible)} {pending}
    onToggle={() => void access(false)} onCopy={() => void access(true)} />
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
  .response { flex-basis: 100%; overflow-wrap: anywhere; }
</style>
