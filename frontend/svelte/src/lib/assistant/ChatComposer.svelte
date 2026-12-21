<script lang="ts">
  import PromptPicker from "./PromptPicker.svelte";
  import type { AssistantModel } from "./assistant-api";

  let {
    draft = $bindable(""),
    models,
    modelsLoading,
    selectedModel,
    streaming,
    activeModeLabel,
    onSelectModel,
    onClearMode,
    onSubmit,
    onStop,
    prompts = [],
    onPick,
    profileModel,
    textareaEl = $bindable(),
  }: {
    draft: string;
    models: AssistantModel[];
    modelsLoading: boolean;
    selectedModel: string;
    streaming: boolean;
    activeModeLabel: string | null;
    onSelectModel: (model: string) => void;
    onClearMode: () => void;
    onSubmit: () => void;
    onStop: () => void;
    prompts?: string[];
    onPick?: (prompt: string) => void;
    profileModel?: string;
    textareaEl?: HTMLTextAreaElement;
  } = $props();
  const uid = $props.id();

  let picker = $state<ReturnType<typeof PromptPicker>>();
  let width = $state(0);
  let canSend = $derived((draft ?? "").trim().length > 0 && !streaming);

  $effect(() => {
    void draft;
    if (!textareaEl || !width) return;
    textareaEl.style.height = "auto";
    textareaEl.style.height = `${textareaEl.scrollHeight}px`;
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey && !matchMedia("(pointer: coarse)").matches) {
      event.preventDefault();
      if (canSend) onSubmit();
    }
  }
</script>

<form class="composer-shell" aria-label="Message composer" onsubmit={(event) => { event.preventDefault(); if (canSend) onSubmit(); }}>
  {#if activeModeLabel}
    <button type="button" class="mode-clear" onclick={onClearMode} aria-label={`Clear ${activeModeLabel}`} title={`Clear ${activeModeLabel}`}>
      <span>{activeModeLabel}</span>
      <svg width="16" height="16" aria-hidden="true"><use href="#g-xmark" /></svg>
    </button>
  {/if}
  <label for={`${uid}-prompt`} class="sr-only">Message Alfa Assistant</label>
  <textarea
    bind:this={textareaEl}
    bind:clientWidth={width}
    id={`${uid}-prompt`}
    class="composer-input"
    rows="1"
    bind:value={draft}
    onkeydown={handleKeydown}
    oninput={(event) => picker?.suggest(event.currentTarget.value)}
    placeholder={onPick ? "Message Alfa · / for prompts" : "Message Alfa"}
  ></textarea>
  <div class="composer-bar">
    {#if onPick}
      <PromptPicker bind:this={picker} {prompts} onPick={(prompt) => {
        if (draft === "/") draft = "";
        onPick?.(prompt);
      }} />
    {/if}
    {#if profileModel}
      <span class="profile-model" title={profileModel}>{profileModel}</span>
    {:else}
      <label class="model-picker">
        <span class="sr-only">Model</span>
        <select class="composer-model"
          value={selectedModel}
          disabled={modelsLoading || streaming || models.length === 0}
          onchange={(event) => onSelectModel(event.currentTarget.value)}
        >
          {#if modelsLoading}
            <option value="">Loading models...</option>
          {:else if models.length === 0}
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
    {/if}
    {#if streaming}
      <button type="button" class="send-action" onclick={onStop} aria-label="Stop" title="Stop response">
        <span class="stop-square" aria-hidden="true"></span>
      </button>
    {:else}
      <button type="submit" class="send-action" disabled={!canSend} aria-label="Send message" title="Send message">
        <svg width="23" height="23" aria-hidden="true"><use href="#g-arrowup" /></svg>
      </button>
    {/if}
  </div>
</form>

<style>
  .composer-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 0.75rem 0.75rem 0.5625rem;
    gap: 0.5rem;
    min-width: 0;
    color: var(--text);
    border: 1px solid transparent;
    border-radius: clamp(1rem, calc(var(--feature-panel-radius) + 0.625rem), 1.5rem);
    background: color-mix(in srgb, var(--text) 8%, var(--panel-solid));
  }
  .composer-shell:focus-within { outline: 1px solid var(--muted); outline-offset: -1px; }
  .composer-input {
    display: block;
    width: 100%;
    min-height: 3rem;
    max-height: clamp(3rem, 28cqh, 11.25rem);
    padding: 0;
    resize: none;
    overflow-y: auto;
    background: transparent;
    color: inherit;
    border: 0;
    border-radius: 0;
    font: inherit;
    font-size: max(0.875rem, 1em);
    line-height: 1.65;
  }
  .composer-input::placeholder { color: var(--muted); opacity: 1; }
  .composer-shell .composer-input:focus-visible { outline-color: transparent; }
  .composer-bar, .mode-clear, .send-action { display: flex; align-items: center; gap: 0.375rem; }
  .model-picker, .profile-model { min-width: 0; margin-inline-start: auto; }
  .model-picker select, .profile-model, .mode-clear span {
    font-size: 0.875em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .model-picker select {
    field-sizing: content;
    background-color: transparent;
    padding-block: 0;
    padding-inline-start: 0.375rem;
    min-height: max(2.25rem, var(--ui-control-height));
    max-width: min(100%, 18rem);
    cursor: pointer;
  }
  .model-picker select:disabled { opacity: 1; color: var(--muted); cursor: default; }
  .mode-clear {
    align-self: flex-start;
    padding-block: 0;
    background: var(--panel-solid);
    border-radius: 999px;
    max-width: 100%;
  }
  .mode-clear svg { flex-shrink: 0; }
  .mode-clear:hover, .model-picker select:enabled:hover { background-color: var(--fill); }
  .send-action {
    flex: none;
    border-radius: 50%;
    justify-content: center;
    width: var(--ui-control-height);
    height: var(--ui-control-height);
    padding: 0;
    color: var(--accent-text);
    background: var(--feature-action);
  }
  .send-action:disabled { opacity: 0.45; cursor: default; }
  .stop-square { width: 0.8rem; height: 0.8rem; background: currentColor; }
  @media (any-pointer: coarse) {
    .composer-input, .model-picker select { font-size: max(1rem, 1em); }
  }
  @media (forced-colors: active) {
    .composer-shell { border-color: CanvasText; }
    .composer-shell:focus-within { outline: 2px solid Highlight; }
  }
</style>
