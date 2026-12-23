<script lang="ts">
  import type { AssistantModel } from "./assistant-api";
  let { models, modelsLoading, selectedModel, disabled, onSelectModel }: {
    models: AssistantModel[];
    modelsLoading: boolean;
    selectedModel: string;
    disabled: boolean;
    onSelectModel: (model: string) => void;
  } = $props();
</script>

<label class="model-picker">
  <span class="sr-only">Model</span>
  <select class="composer-model" value={selectedModel}
    title={selectedModel || "Default host model"}
    disabled={modelsLoading || disabled || !models.length}
    onchange={(event) => onSelectModel(event.currentTarget.value)}>
    {#if modelsLoading}
      <option value="">Loading models...</option>
    {:else if !models.length}
      <option value="">Default host model</option>
    {:else}
      {#if selectedModel && !models.some((model) => model.ref === selectedModel)}
        <option value={selectedModel}>{selectedModel} (current)</option>
      {/if}
      {#each models as model (model.ref)}
        <option value={model.ref}>{model.name}</option>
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
