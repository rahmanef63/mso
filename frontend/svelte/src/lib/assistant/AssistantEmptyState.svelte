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
    gap: 0.25rem;
    padding: 0.2rem;
    overflow: auto;
    max-width: 100%;
  }
  .starter-grid button {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.875em;
    min-height: var(--ui-control-height);
    padding: 0.25rem 0.625rem;
    border-radius: var(--ui-control-radius);
    color: var(--muted);
    background: transparent;
    text-align: left;
  }
  .starter-grid svg { flex: none; }
  .starter-grid button:hover { background: var(--fill); color: var(--text); }
  @container conversation (width < 30rem) {
    .starter-grid { flex-direction: column; flex-wrap: nowrap; align-items: stretch; justify-content: start; gap: 0; }
    .starter-grid button { border-bottom: var(--feature-rule); flex-shrink: 0; color: var(--text); }
    .starter-grid button:last-child { border-bottom: none; color: var(--feature-action); }
  }
</style>
