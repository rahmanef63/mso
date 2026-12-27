<script lang="ts">
  import type { AssistantModel } from "./assistant-api";
  let { models, modelsLoading, selectedModel, disabled, onSelectModel }: {
    models: AssistantModel[];
    modelsLoading: boolean;
    selectedModel: string;
    disabled: boolean;
    onSelectModel: (model: string) => void;
  } = $props();
  let available = $derived(models.some(m => m.ref === selectedModel));
</script>

<label class="model-picker">
  <span class="sr-only">Model</span>
  <select class="composer-model" value={available ? selectedModel : ""}
    title={available ? selectedModel : "Choose an enabled model in AI Models"}
    disabled={modelsLoading || disabled || !models.length}
    onchange={(event) => onSelectModel(event.currentTarget.value)}>
    {#if modelsLoading}
      <option value="">Loading models...</option>
    {:else if !models.length}
      <option value="">No models enabled</option>
    {:else}
      {#if !available}
        <option value="" disabled>Choose a model</option>
      {/if}
      {#each models as model (model.ref)}
        <option value={model.ref}>{model.provider} · {model.name}</option>
      {/each}
    {/if}
  </select>
</label>

<style>
  .model-picker { min-width: 0; max-width: 14rem; }
  .model-picker select {
    field-sizing: content;
    padding-block: 0;
    padding-inline-start: 0.375rem;
    background-color: transparent;
    max-width: 100%;
    font-size: var(--feature-command-type);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    border-radius: var(--ui-control-radius);
  }
  .model-picker select:disabled { opacity: 1; color: var(--muted); cursor: default; }
  .model-picker select:enabled:hover { background-color: var(--fill); }
  @media (any-pointer: coarse) {
    .model-picker select { font-size: max(1rem, 1em); }
  }
</style>
