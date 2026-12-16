<script lang="ts">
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
    onTools,
    toolsOpen = false,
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
    onTools?: () => void;
    toolsOpen?: boolean;
    profileModel?: string;
    textareaEl?: HTMLTextAreaElement;
  } = $props();
  const uid = $props.id();

  let canSend = $derived(draft.trim().length > 0 && !streaming);

  $effect(() => {
    void draft;
    if (!textareaEl) return;
    textareaEl.style.height = "auto";
    const nextHeight = Math.min(180, Math.max(44, textareaEl.scrollHeight));
    textareaEl.style.height = `${nextHeight}px`;
  });

  function handleKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey && !matchMedia("(pointer: coarse)").matches) {
      event.preventDefault();
      if (canSend) onSubmit();
    }
  }
</script>

<form class="composer-shell" onsubmit={(event) => { event.preventDefault(); if (canSend) onSubmit(); }}>
  {#if activeModeLabel}
    <button type="button" class="mode-clear" onclick={onClearMode} aria-label={`Clear ${activeModeLabel}`} title={`Clear ${activeModeLabel}`}>
      <span>{activeModeLabel}</span>
      <svg width="16" height="16" aria-hidden="true"><use href="#g-xmark" /></svg>
    </button>
  {/if}
  <label for={`${uid}-prompt`} class="sr-only">Message Alfa Assistant</label>
  <textarea
    bind:this={textareaEl}
    id={`${uid}-prompt`}
    class="composer-input"
    rows="1"
    bind:value={draft}
    onkeydown={handleKeydown}
    placeholder="Ask Alfa anything"
  ></textarea>
  <div class="composer-bar">
    {#if onTools}
      <button type="button" class="tools-toggle" aria-expanded={toolsOpen} aria-label="Profiles & Tools"
        title="Profiles, playbooks, tools and sessions" onclick={onTools}>
        <svg width="20" height="20" aria-hidden="true"><use href="#g-sliders" /></svg>
        <span>Tools</span>
      </button>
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
    display: flex;
    flex-direction: column;
    padding: 0.45rem;
    border: 1px solid color-mix(in srgb, var(--text) 22%, transparent);
    border-radius: var(--feature-panel-radius);
    background: var(--panel-solid);
    width: 100%;
    min-width: 0;
    gap: 0.2rem;
  }
  .composer-shell:has(.composer-input:focus-visible) {
    outline: 2px solid var(--feature-action);
    outline-offset: -2px;
  }
  .composer-shell:has(.composer-input:focus-visible) .composer-input { outline-color: transparent; }
  .composer-input {
    min-width: 0;
    min-height: max(44px, var(--ui-control-height));
    max-height: clamp(44px, 25cqh, 11rem);
    padding: 0.55rem 0.7rem;
    resize: none;
    overflow-y: auto;
    background: transparent;
    color: var(--text);
    border: 0;
    border-radius: 1rem;
    font: inherit;
    font-size: max(1rem, 1em);
    line-height: 1.45;
  }
  .composer-bar, .tools-toggle, .mode-clear {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  .model-picker, .profile-model { min-width: 0; flex: 1; }
  .model-picker select { width: 100%; }
  .model-picker select, .profile-model, .mode-clear span {
    font-size: 0.875em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .model-picker select {
    background-color: transparent;
    padding-inline-start: 0.375rem;
    color: var(--muted);
  }
  .mode-clear {
    align-self: flex-start;
    color: var(--feature-action);
    background: var(--feature-panel);
    border-radius: var(--ui-control-radius);
    max-width: 100%;
  }
  .composer-bar button, .mode-clear svg { flex-shrink: 0; }
  .composer-bar button {
    border-radius: var(--ui-control-radius);
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: max(2.1rem, var(--ui-control-height));
    min-height: max(2.1rem, var(--ui-control-height));
    padding: 0;
  }
  .tools-toggle { background: transparent; font-size: 0.875em; }
  .tools-toggle span { display: none; }
  .tools-toggle:is(:hover, [aria-expanded="true"]), .model-picker select:hover { background-color: var(--fill); }
  .send-action { margin-inline-start: auto; background: var(--feature-action); color: var(--accent-text); }
  .send-action:disabled { opacity: 0.38; cursor: default; }
  .stop-square { width: 0.8rem; height: 0.8rem; border-radius: 0.1rem; background: currentColor; }
  @container conversation (min-width: 25rem) {
    .composer-bar .tools-toggle { padding-inline: 0.65rem; }
    .tools-toggle span { display: inline; }
  }
</style>
