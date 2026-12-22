<script lang="ts">
  import "./AssistantApp.css";
  import { tick, untrack } from "svelte";
  import { createAssistantController, initialAssistantState, type AssistantState } from "./assistant-controller";
  import { DEFAULT_STARTERS, findPlaybook } from "./assistant-presets";
  import { chatKey, syncDraft } from "./assistant-drafts";
  import ChatHeader from "./ChatHeader.svelte";
  import ChatComposer from "./ChatComposer.svelte";
  import ChatTranscript from "./ChatTranscript.svelte";
  import InspectorDrawer from "./InspectorDrawer.svelte";
  import ThreadsSidebar from "./ThreadsSidebar.svelte";
  import { deleteWinStateKey, getWinState, setWinState } from "../shell/window-feature-state";

  let { autoLoadModels = true, winId, role = "owner" }: {
    autoLoadModels?: boolean; winId?: string; role?: "viewer" | "operator" | "owner" | null;
  } = $props();

  let view = $state.raw<AssistantState>(initialAssistantState());
  let drafts = $state<Record<string, string>>({ [chatKey(null)]: "" });
  let draftKey = $derived(chatKey(view.activeThreadId));
  let paneWidth = $state(0);
  let threadsPreference = $state<boolean | undefined>();
  let compact = $derived(paneWidth < 760);
  let showInspector = $state(false);
  let historyPage = $state(false);
  let showThreads = $derived(compact ? historyPage && !showInspector : (threadsPreference ?? true) && (!showInspector || paneWidth >= 1050));
  let root: HTMLElement;
  let textareaEl = $state<HTMLTextAreaElement>();
  let controller: ReturnType<typeof createAssistantController> | undefined;
  let activeProfile = $derived(view.profiles.find((p) => p.id === view.activeProfileId) ?? null);
  let activePlaybook = $derived(findPlaybook(view.activePlaybookId));
  let activeModeLabel = $derived(activeProfile ? `Profile: ${activeProfile.name}` : activePlaybook ? `Playbook: ${activePlaybook.name}` : null);
  let promptStarters = $derived([...new Set([...(activePlaybook?.starters ?? []), ...DEFAULT_STARTERS])].slice(0, 6));

  $effect(() => {
    const id = winId;
    if (role !== "owner") {
      view = initialAssistantState();
      drafts = {};
      deleteWinStateKey(id, "assistant.drafts");
      deleteWinStateKey(id, "assistant.conversation");
      return;
    }
    drafts = getWinState(id, "assistant.drafts", { [chatKey(null)]: "" });
    const restored = getWinState<Partial<AssistantState>>(id, "assistant.conversation", {});
    view = { ...initialAssistantState(), ...restored };
    const nextController = createAssistantController((next) => {
      syncDraft(drafts, view, next);
      view = next;
      const { activeThreadId, activeThreadTitle, activeThreadCreatedAt, activePlaybookId, selectedModel, messages, streaming } = next;
      const last = messages.at(-1);
      const retained = streaming && last?.role === "assistant"
        ? [...messages.slice(0, -1), { ...last, error: "The response was interrupted. Retry your message." }]
        : messages;
      setWinState(id, "assistant.conversation", {
        activeThreadId, activeThreadTitle, activeThreadCreatedAt, activePlaybookId, selectedModel, messages: retained,
      });
    }, { restored });
    controller = nextController;
    if (autoLoadModels) untrack(() => {
      void nextController.loadModels();
      void nextController.loadWorkspace();
    });
    return () => { nextController.dispose(); controller = undefined; };
  });

  $effect(() => {
    if (role === "owner") setWinState(winId, "assistant.drafts", $state.snapshot(drafts));
  });

  function submitDraft() {
    const text = drafts[draftKey]?.trim();
    if (!text || view.streaming || !controller) return;
    drafts[draftKey] = "";
    if (!matchMedia("(pointer: coarse)").matches) textareaEl?.focus();
    void controller?.sendMessage(text);
  }

  async function pickStarter(prompt: string) {
    const draft = drafts[draftKey] ?? "";
    drafts[draftKey] = draft.trim() ? `${draft}\n${prompt}` : prompt;
    if (compact) showInspector = historyPage = false;
    await tick();
    textareaEl?.focus();
  }

  async function togglePanel(history: boolean, open: boolean) {
    if (history) {
      if (compact) historyPage = open;
      else threadsPreference = open;
      if (open) showInspector = false;
    } else {
      showInspector = open;
      historyPage = false;
    }
    await tick();
    const selector = history
      ? open ? ".threads-pane .find-chat" : ".show-chats"
      : open ? ".drawer-tabs [aria-selected=true]" : ".tools-toggle";
    root?.querySelector<HTMLElement>(selector)?.focus();
  }

  // The shell maps a popped URL to its app, so this opens or focuses the Settings window in place.
  function openSettings() {
    history.pushState({ msoPath: "/settings" }, "", "/settings");
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }

  async function openChat(id?: string) {
    if (id && view.activeThreadId !== id) await controller?.selectThread(id);
    if (id && view.activeThreadId !== id) return;
    if (!id) controller?.newChat();
    historyPage = false;
    await tick();
    textareaEl?.focus();
  }
</script>

<section
  class="assistant-shell"
  bind:clientWidth={paneWidth} bind:this={root}
  aria-label="Alfa Assistant"
  aria-busy={view.streaming || view.modelsLoading}
  data-assistant-streaming={view.streaming ? "true" : "false"}
>
  {#if role !== "owner"}
    <p class="feedback pending" role="status">Owner role is required to use Alfa Assistant.</p>
  {:else}
  <div class="cockpit-grid" class:compact class:has-threads={showThreads} class:has-inspector={showInspector}>
    {#if showThreads}
      <ThreadsSidebar
        threads={view.threads} activeThreadId={view.activeThreadId}
        status={view.threadsStatus} note={view.threadsNote}
        onSelect={openChat} onNew={() => openChat()}
        onRename={(id, title) => void controller?.renameThread(id, title)}
        onReload={() => void controller?.loadThreads()}
        onDelete={async (id) => {
          if (!await controller?.deleteThread(id)) return false;
          delete drafts[chatKey(id)];
          return true;
        }}
        onClose={() => togglePanel(true, false)}
      />
    {/if}

    <div class="chat-pane" class:entry-chat={!view.messages.length}>
      <ChatHeader title={view.activeThreadTitle} {showThreads} {showInspector}
        onHistory={() => togglePanel(true, true)} onNew={() => openChat()}
        onTools={() => togglePanel(false, !showInspector)}
      />
      {#if view.error && view.error !== view.messages.at(-1)?.error}
        <div class="feedback error assistant-banner" role="alert">
          <p>{view.error}</p>
          <button type="button" disabled={view.streaming || view.modelsLoading} onclick={() => controller?.loadModels()}>Reload models</button>
        </div>
      {/if}
      {#if !view.messages.length}
        <h2 class="welcome">What would you like to do?</h2>
        {#if !view.providerReady && !activeProfile}
          <div class="feedback pending setup-note" role="status">
            <p>Alfa needs an AI provider before it can answer. Connect one in Settings, under AI Models.</p>
            <button type="button" onclick={openSettings}>Open Settings</button>
            <button type="button" disabled={view.modelsLoading} onclick={() => controller?.loadModels()}>Check again</button>
          </div>
        {/if}
      {:else}
        <ChatTranscript messages={view.messages} streaming={view.streaming}
          hidden={compact && (historyPage || showInspector)} thread={view.activeThreadId}
          onRetry={() => void controller?.retryLast()} />
      {/if}
      <ChatComposer bind:textareaEl prompts={promptStarters} onPick={pickStarter}
        profileModel={activeProfile?.model.model}
        bind:draft={drafts[draftKey]}
        models={view.models} modelsLoading={view.modelsLoading} selectedModel={view.selectedModel}
        streaming={view.streaming} {activeModeLabel}
        onSelectModel={(model) => controller?.selectModel(model)}
        onClearMode={() => { controller?.selectProfile(null); controller?.selectPlaybook(null); }}
        onSubmit={submitDraft}
        onStop={() => controller?.stopStreaming()}
      />
    </div>

    {#if showInspector}
      <InspectorDrawer
        profiles={view.profiles} profilesStatus={view.profilesStatus} profilesNote={view.profilesNote}
        activeProfileId={view.activeProfileId} activePlaybookId={view.activePlaybookId}
        tools={view.tools} toolsScope={view.toolsScope} toolsStatus={view.toolsStatus} toolsNote={view.toolsNote}
        sessions={view.sessions} sessionsStatus={view.sessionsStatus} sessionsNote={view.sessionsNote}
        cockpit={view.cockpit}
        onSelectProfile={(id) => {
          controller?.selectProfile(id);
          if (!id) controller?.selectPlaybook(null);
          if (compact) void togglePanel(false, false);
        }}
        onSelectPlaybook={(id) => controller?.selectPlaybook(id)}
        onPickStarter={pickStarter}
        onRefresh={() => void controller?.refreshInspector()}
        onClose={() => togglePanel(false, false)}
      />
    {/if}
  </div>
  {/if}
</section>
