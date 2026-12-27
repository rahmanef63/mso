<script lang="ts">
  import ChatTranscript from "./ChatTranscript.svelte";
  import ChatComposer from "./ChatComposer.svelte";
  import AlfaMark from "./AlfaMark.svelte";
  import { DEFAULT_STARTERS, findPlaybook } from "./assistant-presets";
  import { roomRecipients } from "./room-delivery";
  import type { ComposerSubmission } from "./composer";
  import type { createAssistantController, AssistantState } from "./assistant-controller";
  let { view, controller, draftKey, draft = $bindable(""), textareaEl = $bindable(), hidden, openSettings, pickStarter, submitDraft, hasUnsent, restoreUnsent, onInspect }: {
    view: AssistantState;
    controller: ReturnType<typeof createAssistantController>;
    draftKey: string;
    draft: string;
    textareaEl?: HTMLTextAreaElement;
    hidden: boolean;
    hasUnsent: boolean;
    restoreUnsent: () => void;
    openSettings: () => void;
    pickStarter: (text: string) => void;
    submitDraft: (payload: ComposerSubmission) => boolean;
    onInspect: (id: string) => void;
  } = $props();

  let activeProfile = $derived(view.profiles.find((p) => p.id === view.activeProfileId) ?? null);
  let activePlaybook = $derived(findPlaybook(view.activePlaybookId));
  let activeModeLabel = $derived(activeProfile ? `Profile: ${activeProfile.name}` : activePlaybook ? `Playbook: ${activePlaybook.name}` : null);
  let promptStarters = $derived([...new Set([...(activePlaybook?.starters ?? []), ...DEFAULT_STARTERS])].slice(0, 6));
</script>

{#if view.error && view.error !== view.messages.at(-1)?.error}
  <div class="feedback error assistant-banner" role="alert">
    <p>{view.error}</p>
    <button type="button" disabled={view.streaming || view.modelsLoading} onclick={() => { void controller.loadModels(); void controller.refreshInspector(); }}>Refresh</button>
  </div>
{/if}
{#if !view.messages.length}
  <div class="welcome">
    <div class="alfa-identity"><AlfaMark size={40} /><span>Alfa</span></div>
    <h2>{activeProfile?.name ?? activePlaybook?.name ?? "What needs your attention?"}</h2>
    <p>Type @ to choose a recipient or / to browse prompts.</p>
    {#if !activeProfile && !draft?.trim() && view.models.some(m => m.ref === view.selectedModel)}
      <div class="alfa-start" role="group" aria-label="Start a draft">
        {#each promptStarters.slice(0, 3) as starter (starter)}
          {@const icon = ["clock", "folder", "sliders"][DEFAULT_STARTERS.indexOf(starter)] ?? "compose"}
          <button type="button" onclick={() => pickStarter(starter)}>
            <svg width="18" height="18" aria-hidden="true"><use href={`#g-${icon}`} /></svg>
            <span>{starter}</span>
          </button>
        {/each}
      </div>
    {/if}
  </div>
{:else}
  <ChatTranscript messages={view.messages} streaming={view.streaming}
    {hidden} {onInspect} canRetry={!activeProfile} checkTask={controller.checkTask} canCheck={controller.canCheck} thread={view.activeThreadId}
    onRetry={() => void controller.retryLast()} />
{/if}
{#snippet alfaSetup()}
{#if hasUnsent}
  <div class="feedback pending setup-note" role="status">
    <p>Your earlier message was not sent.</p>
    <button type="button" disabled={view.streaming} onclick={restoreUnsent}>
      {draft ? "Add unsent text to draft" : "Restore unsent draft"}
    </button>
  </div>
{/if}
{#if !view.modelsLoading && !activeProfile && !view.models.some(model => model.ref === view.selectedModel)}
  <div class="feedback pending setup-note" role="status">
    <p>{!view.providerReady ? "Verify a connected provider in Settings → AI Models to use Alfa."
      : !view.models.length ? "No models are available. Check the connection and enable a model in Settings."
      : "Choose an available model. Your previous selection was not replaced."}</p>
    {#if view.models.length}
      <button type="button" disabled={view.streaming}
        onclick={() => (textareaEl?.form?.querySelector<HTMLSelectElement>(".composer-model") ?? textareaEl)?.focus()}>Choose model</button>
    {:else}
      <button type="button" onclick={openSettings}>Open Settings</button>
      <button type="button" onclick={() => controller.loadModels()}>Check again</button>
    {/if}
  </div>
{/if}
{/snippet}
<ChatComposer {alfaSetup} bind:textareaEl prompts={promptStarters} onPick={pickStarter}
  profileModel={activeProfile?.model.model}
  bind:draft sessionKey={draftKey} recipients={roomRecipients(view)} activeProfileId={view.activeProfileId}
  models={view.models} modelsLoading={view.modelsLoading} selectedModel={view.selectedModel}
  streaming={view.streaming} {activeModeLabel}
  onSelectModel={(model) => controller.selectModel(model)}
  onClearMode={() => { controller.selectProfile(null); controller.selectPlaybook(null); }}
  onSubmit={submitDraft}
  onStop={() => controller.stopStreaming()}
/>
