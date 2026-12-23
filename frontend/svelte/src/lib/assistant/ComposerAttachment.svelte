<script lang="ts">
  import { onDestroy } from "svelte";
  import { readAttachment, type TextAttachment } from "./composer";

  let {
    file = $bindable(), reading = $bindable(false), error = $bindable(""), disabled,
  }: {
    file?: TextAttachment;
    reading: boolean;
    error: string;
    disabled: boolean;
  } = $props();

  let input: HTMLInputElement;
  let disposed = false;
  onDestroy(() => { disposed = true; });

  async function chooseFile() {
    const item = input.files?.[0];
    input.value = "";
    if (!item || disabled || reading || disposed) return;
    error = "";
    reading = true;
    file = undefined;
    try {
      const attachment = await readAttachment(item);
      if (!disposed) file = attachment;
    } catch (reason) {
      if (!disposed) error = reason instanceof Error ? reason.message : "Could not read the file.";
    } finally {
      if (!disposed) reading = false;
    }
  }
</script>

<input bind:this={input} type="file" hidden accept=".txt,.md" disabled={disabled || reading}
  aria-label="Text attachment" onchange={chooseFile} />
<button class="attach-file" type="button" disabled={disabled || reading}
  title="Attach text (.txt or .md, up to 4 KiB)" aria-label="Attach text file" onclick={() => input.click()}>
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M21 11 11.4 20.6a6 6 0 0 1-8.5-8.5L13.1 1.9a4 4 0 1 1 5.7 5.7L8.6 17.8a2 2 0 0 1-2.9-2.9L15 5.7" />
  </svg>
</button>
