<script lang="ts">
  import "./AssistantApp.css";
  import { onMount, tick } from "svelte";
  import { createAssistantController, initialAssistantState, type AssistantState } from "./assistant-controller";
  import { DEFAULT_STARTERS, findPlaybook } from "./assistant-presets";
  import { chatKey, syncDraft } from "./assistant-drafts";
  import AssistantEmptyState from "./AssistantEmptyState.svelte";
  import ChatComposer from "./ChatComposer.svelte";
  import ChatMessageItem from "./ChatMessageItem.svelte";
  import InspectorDrawer from "./InspectorDrawer.svelte";
  import ThreadsSidebar from "./ThreadsSidebar.svelte";

  let { autoLoadModels = true }: { autoLoadModels?: boolean } = $props();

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
  let follow = $state(true);
  let logEl = $state<HTMLDivElement | undefined>(undefined);
  let controller: ReturnType<typeof createAssistantController> | undefined;
  let activeProfile = $derived(view.profiles.find((p) => p.id === view.activeProfileId) ?? null);
  let activePlaybook = $derived(findPlaybook(view.activePlaybookId));
  let activeModeLabel = $derived(activeProfile ? `Profile: ${activeProfile.name}` : activePlaybook ? `Playbook: ${activePlaybook.name}` : null);
  let promptStarters = $derived(
    [...new Set([...(activePlaybook?.starters ?? []), ...DEFAULT_STARTERS])].slice(0, 6),
  );

  $effect(() => {
    void view.messages;
    if (logEl && follow) logEl.scrollTop = logEl.scrollHeight;
  });

  onMount(() => {
    controller = createAssistantController((next) => {
      syncDraft(drafts, view, next);
      view = next;
    });
    if (autoLoadModels) {
      void controller.loadModels();
      void controller.loadWorkspace();
    }
    return () => controller?.dispose();
  });

  function submitDraft() {
    const text = drafts[draftKey]?.trim();
    if (!text || view.streaming) return;
    follow = true;
    drafts[draftKey] = "";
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
      ? open ? "#assistant-thread-search" : ".show-chats"
      : open ? ".drawer-head button" : ".tools-toggle";
    root?.querySelector<HTMLElement>(selector)?.focus();
  }

  async function openChat(id?: string) {
    if (id && view.activeThreadId !== id) await controller?.selectThread(id);
    if (id && view.activeThreadId !== id) return;
    if (!id) controller?.newChat();
    follow = true;
    historyPage = false;
    await tick();
    if (!id || compact) textareaEl?.focus();
  }
</script>

<section
  class="assistant-shell"
  bind:clientWidth={paneWidth}
  bind:this={root}
  aria-label="Alfa Assistant"
  aria-busy={view.streaming || view.modelsLoading}
  data-assistant-streaming={view.streaming ? "true" : "false"}
>
  <div class="cockpit-grid" class:compact class:has-threads={showThreads} class:has-inspector={showInspector}>
    {#if showThreads}
      <ThreadsSidebar
        threads={view.threads}
        activeThreadId={view.activeThreadId}
        status={view.threadsStatus}
        note={view.threadsNote}
        onSelect={openChat}
        onNew={() => openChat()}
        onRename={(id, title) => void controller?.renameThread(id, title)}
        onDelete={(id) => { delete drafts[chatKey(id)]; void controller?.deleteThread(id); }}
        onClose={() => togglePanel(true, false)}
      />
    {/if}

    <div class="chat-pane">
      {#if !showThreads || view.activeThreadTitle}
        <div class="chat-controls">
          {#if !showThreads}
            <button type="button" class="show-chats" aria-expanded={showThreads} onclick={() => togglePanel(true, true)}>
              <svg width="19" height="19" aria-hidden="true"><use href="#g-list" /></svg> Chats
            </button>
          {/if}
          <span title={view.activeThreadTitle ?? ""}>{view.activeThreadTitle ?? ""}</span>
          {#if !showThreads}
            <button type="button" aria-label="New chat" title="New chat" onclick={() => openChat()}>
              <svg width="20" height="20" aria-hidden="true"><use href="#g-compose" /></svg>
            </button>
          {/if}
        </div>
      {/if}
      {#if view.error && view.error !== view.messages.at(-1)?.error}
        <div class="feedback error assistant-banner" role="alert">
          <p>{view.error}</p>
          <button type="button" disabled={view.streaming || view.modelsLoading} onclick={() => controller?.loadModels()}>Reload models</button>
        </div>
      {/if}
      {#if !view.messages.length}
        <div class="welcome"><h2>What can I help with?</h2><AssistantEmptyState prompts={promptStarters} onPick={pickStarter} /></div>
      {:else}
        <div bind:this={logEl} class="chat-log" role="log" aria-live="polite" aria-label="Alfa Assistant conversation"
          onscroll={({ currentTarget: el }) => { follow = el.scrollHeight - el.scrollTop - el.clientHeight < 50; }}>
          {#each view.messages as msg, idx (msg.id)}
            <ChatMessageItem
              {msg}
              streaming={view.streaming}
              isLastAssistant={idx === view.messages.length - 1}
              onRetry={() => void controller?.retryLast()}
            />
          {/each}
        </div>
        {#if !follow}
          <button type="button" class="latest" onclick={() => { follow = true; }}>Jump to latest</button>
        {/if}
      {/if}
      <ChatComposer bind:textareaEl
        onTools={() => togglePanel(false, !showInspector)}
        toolsOpen={showInspector}
        profileModel={activeProfile ? activeProfile.model.model : undefined}
        bind:draft={drafts[draftKey]}
        models={view.models}
        modelsLoading={view.modelsLoading}
        selectedModel={view.selectedModel}
        streaming={view.streaming}
        {activeModeLabel}
        onSelectModel={(model) => controller?.selectModel(model)}
        onClearMode={() => { controller?.selectProfile(null); controller?.selectPlaybook(null); }}
        onSubmit={submitDraft}
        onStop={() => controller?.stopStreaming()}
      />
    </div>

    {#if showInspector}
      <InspectorDrawer
        profiles={view.profiles}
        profilesStatus={view.profilesStatus}
        profilesNote={view.profilesNote}
        activeProfileId={view.activeProfileId}
        activePlaybookId={view.activePlaybookId}
        tools={view.tools}
        toolsScope={view.toolsScope}
        toolsStatus={view.toolsStatus}
        toolsNote={view.toolsNote}
        sessions={view.sessions}
        sessionsStatus={view.sessionsStatus}
        sessionsNote={view.sessionsNote}
        cockpit={view.cockpit}
        onSelectProfile={(id) => controller?.selectProfile(id)}
        onSelectPlaybook={(id) => controller?.selectPlaybook(id)}
        onPickStarter={pickStarter}
        onRefresh={() => void controller?.refreshInspector()}
        onClose={() => togglePanel(false, false)}
      />
    {/if}
  </div>
</section>
