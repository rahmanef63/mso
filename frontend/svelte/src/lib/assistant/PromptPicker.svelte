<script lang="ts">
  import { tick } from "svelte";
  import { DEFAULT_STARTERS } from "./assistant-presets";

  let { prompts, onPick }: {
    prompts: string[];
    onPick: (prompt: string) => void;
  } = $props();

  const shortcuts = [
    ["clock", "Check uptime"], ["folder", "List projects"], ["sliders", "Check services"],
    ["search", "Review logs"], ["grid", "List skills"], ["disk", "Check storage"],
  ];

  let trigger: HTMLButtonElement;
  let panel = $state<HTMLDivElement>();
  let expanded = $state(false);
  const id = $props.id();

  export function suggest(text: string) {
    expanded = text === "/";
  }

  async function open() {
    expanded = true;
    await tick();
    panel?.querySelector("button")?.focus({ preventScroll: true });
  }

  function close() {
    expanded = false;
    trigger.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent) {
    if (!expanded || !panel) return;
    const fromInput = event.target === trigger.form?.querySelector("textarea");
    if (!fromInput && !panel.contains(event.target as Node)) return;
    if (fromInput && event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      expanded = false;
      return;
    }
    if (fromInput && event.key !== "ArrowDown") return;
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      close();
      return;
    }
    const items = Array.from(panel.querySelectorAll("button"));
    const index = items.indexOf(event.target as HTMLButtonElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined || !items.length) return;
    event.preventDefault();
    items[(next + items.length) % items.length].focus();
  }

  function dismiss(event: Event) {
    const node = event.target as Node;
    if (expanded && !trigger.contains(node) && !panel?.contains(node)) expanded = false;
  }
</script>

<svelte:window onkeydown={navigate} onpointerdown={dismiss} onfocusin={dismiss} />
<button type="button" class="add-prompt" bind:this={trigger}
  aria-expanded={expanded} aria-controls={expanded ? id : undefined}
  aria-label="Suggested prompts" title="Suggested prompts"
  onclick={() => expanded ? close() : open()}>
  <svg width="19" height="19" aria-hidden="true"><use href="#g-plus" /></svg>
</button>
{#if expanded}
  <div class="prompt-list" role="group" aria-label="Suggested prompts" {id} bind:this={panel}>
    {#each prompts as prompt (prompt)}
      {@const [icon, label] = shortcuts[DEFAULT_STARTERS.indexOf(prompt)] ?? ["compose", prompt]}
      <button type="button" title={prompt} onclick={() => { expanded = false; onPick(prompt); }}>
        <svg width="18" height="18" aria-hidden="true"><use href={`#g-${icon}`} /></svg>
        {label}
      </button>
    {/each}
  </div>
{/if}

<style>
  button {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.375rem 0.625rem;
    border-radius: var(--ui-control-radius);
    background: transparent;
    text-align: start;
  }
  .add-prompt {
    flex: none;
    justify-content: center;
    padding: 0;
    width: var(--ui-control-height);
    color: var(--muted);
    border-radius: 50%;
  }
  button:is(:hover, [aria-expanded="true"]) { color: var(--text); background: var(--fill); }
  svg { flex: none; }
  .prompt-list {
    position: absolute;
    z-index: 2;
    inset-inline-start: 0;
    bottom: calc(100% + 0.375rem);
    display: grid;
    width: min(19rem, 100%);
    padding: 0.375rem;
    max-height: clamp(4.5rem, 43cqh, 20rem);
    overflow-y: auto;
    overscroll-behavior: contain;
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    background: var(--panel-solid);
    box-shadow: 0 0.5rem 2rem var(--glass-shadow);
  }
  @container conversation (max-height: 40rem) {
    .prompt-list { bottom: calc(var(--ui-control-height) + 1.125rem); max-height: 30cqh; }
  }
</style>
