<script lang="ts">
  import ChatTranscript from "./ChatTranscript.svelte";
  import ChatComposer from "./ChatComposer.svelte";
  import AlfaMark from "./AlfaMark.svelte";
  import { DEFAULT_STARTERS, findPlaybook } from "./assistant-presets";
  import { roomRecipients } from "./room-delivery";
  import type { ComposerSubmission } from "./composer";
  import type { createAssistantController, AssistantState } from "./assistant-controller";
  let { view, controller, draftKey, draft = $bindable(""), textareaEl = $bindable(), hidden, openSettings, pickStarter, submitDraft, onInspect }: {
    view: AssistantState;
    controller: ReturnType<typeof createAssistantController>;
    draftKey: string;
    draft: string;
    textareaEl?: HTMLTextAreaElement;
    hidden: boolean;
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
    <AlfaMark size={50} />
    <h2>What would you like to do?</h2>
    <p>Type @ to choose a recipient or / for a prompt.</p>
  </div>
  {#if !view.providerReady && !activeProfile}
    <div class="feedback pending setup-note" role="status">
      <p>Alfa needs an AI provider before it can answer. Connect one in Settings, under AI Models.</p>
      <button type="button" onclick={openSettings}>Open Settings</button>
      <button type="button" disabled={view.modelsLoading} onclick={() => controller.loadModels()}>Check again</button>
    </div>
  {/if}
{:else}
  <ChatTranscript messages={view.messages} streaming={view.streaming}
    {hidden} {onInspect} canRetry={!activeProfile} checkTask={controller.checkTask} canCheck={controller.canCheck} thread={view.activeThreadId}
    onRetry={() => void controller.retryLast()} />
{/if}
<ChatComposer bind:textareaEl prompts={promptStarters} onPick={pickStarter}
  profileModel={activeProfile?.model.model}
  bind:draft sessionKey={draftKey} recipients={roomRecipients(view)} activeProfileId={view.activeProfileId}
  models={view.models} modelsLoading={view.modelsLoading} selectedModel={view.selectedModel}
  streaming={view.streaming} {activeModeLabel}
  onSelectModel={(model) => controller.selectModel(model)}
  onClearMode={() => { controller.selectProfile(null); controller.selectPlaybook(null); }}
  onSubmit={submitDraft}
  onStop={() => controller.stopStreaming()}
/>
