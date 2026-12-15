<script lang="ts">
  import { DEFAULT_STARTERS } from "./assistant-presets";

  let { prompts, onPick }: {
    prompts: string[];
    onPick: (prompt: string) => void;
  } = $props();

  const shortcuts = [
    ["clock", "Check uptime"], ["folder", "List projects"], ["sliders", "Check services"],
    ["search", "Review logs"], ["grid", "List skills"], ["disk", "Check storage"],
  ];
  let expanded = $state(false);
</script>

<div class="starter-grid" role="group" aria-label="Suggested prompts">
  {#each prompts.slice(0, expanded ? prompts.length : 3) as prompt (prompt)}
    {@const [icon, label] = shortcuts[DEFAULT_STARTERS.indexOf(prompt)] ?? ["compose", prompt]}
    <button type="button" title={prompt} onclick={() => onPick(prompt)}>
      <svg width="18" height="18" aria-hidden="true"><use href={`#g-${icon}`} /></svg>
      {label}
    </button>
  {/each}
  {#if prompts.length > 3}
    <button type="button" aria-expanded={expanded} onclick={() => { expanded = !expanded; }}>
      {expanded ? "Fewer ideas" : "More ideas"}
    </button>
  {/if}
</div>

<style>
  .starter-grid {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-content: flex-start;
    gap: 0.45rem;
    padding: 0.35rem;
    overflow: auto;
    max-width: 100%;
  }
  .starter-grid button {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.875em;
    min-height: var(--ui-control-height);
    padding: 0.45rem 0.8rem;
    border-radius: 1.5rem;
    border: var(--feature-rule);
    color: var(--muted);
    background: transparent;
    text-align: left;
  }
  .starter-grid svg { flex: none; }
  .starter-grid button:hover { background: var(--fill); color: var(--text); }
  @container conversation (width < 25rem) {
    .starter-grid { flex-direction: column; flex-wrap: nowrap; align-items: start; justify-content: start; gap: 0; }
    .starter-grid button { border-color: transparent; flex-shrink: 0; }
  }
  @container conversation (width < 25rem) and (height < 26rem) {
    .starter-grid { flex-direction: row; flex-wrap: wrap; }
    .starter-grid button { font-size: 0.8em; padding-inline: 0.45rem; }
  }
</style>
