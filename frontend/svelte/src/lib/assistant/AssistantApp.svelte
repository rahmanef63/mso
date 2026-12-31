<script lang="ts">
  import "./AssistantApp.css";
  import "./conversation-chrome.css";
  import { trapFocus } from "../shell/focus-scope";
  import { tick, untrack } from "svelte";
  import { createAssistantController, initialAssistantState, type AssistantState } from "./assistant-controller";
  import type { DrawerTab, RoomPage } from "./assistant-types";
  import { markInterruption } from "./assistant-thread-identity";
  import type { ComposerSubmission } from "./composer";
  import AgentBoard from "./AgentBoard.svelte";
  import ActivityHistory from "./ActivityHistory.svelte";
  import { chatKey, recoverRejectedDraft, rejectedKey, restoreRejectedDraft, syncDraft } from "./assistant-drafts";
  import ChatHeader from "./ChatHeader.svelte";
  import RoomConversation from "./RoomConversation.svelte";
  import InspectorDrawer from "./InspectorDrawer.svelte";
  import ThreadsSidebar from "./ThreadsSidebar.svelte";
  import { deleteWinStateKey, getWinState, setWinState } from "../shell/window-feature-state";

  let { autoLoadModels = true, winId, role = null }: {
    autoLoadModels?: boolean; winId?: string; role?: "viewer" | "operator" | "owner" | null;
  } = $props();

  let view = $state.raw<AssistantState>(initialAssistantState());
  let drafts = $state<Record<string, string>>({ [chatKey(null)]: "" });
  let draftKey = $derived(chatKey(view.activeThreadId));
  let paneWidth = $state(0);
  let threadsPreference = $state<boolean | undefined>();
  // A 320px sidebar and a 520px conversation fit before the inspector can dock.
  let overlayThreads = $derived(paneWidth < 840);
  let compact = $derived(paneWidth < 1100);
  let mobileInspector = $state(false);
  let desktopInspector = $state<boolean | undefined>();
  let showInspector = $derived(compact ? mobileInspector : (desktopInspector ?? !!view.messages.length));
  let page = $state<RoomPage>("chat");
  let tab = $state<DrawerTab>("summary");
  let messageId = $state<string | null>(null);
  let historyPage = $state(false);
  let showThreads = $derived(overlayThreads ? historyPage && !showInspector : (threadsPreference ?? true));
  let panelOpen = $derived((overlayThreads && showThreads) || (compact && showInspector));
  let root: HTMLElement;
  let recoverable: string | undefined;
  let textareaEl = $state<HTMLTextAreaElement>();
  let controller = $state.raw<ReturnType<typeof createAssistantController>>();
  const refresh = () => { void controller?.refreshInspector(); void controller?.loadModels(); };

  $effect(() => {
    const id = winId;
    if (role !== "owner") {
      view = initialAssistantState();
      drafts = {};
      page = "chat"; mobileInspector = historyPage = false; desktopInspector = undefined; messageId = null;
      deleteWinStateKey(id, "assistant.drafts");
      deleteWinStateKey(id, "assistant.conversation");
      return;
    }
    drafts = getWinState(id, "assistant.drafts", { [chatKey(null)]: "" });
    const restored = getWinState<Partial<AssistantState>>(id, "assistant.conversation", {});
    view = { ...initialAssistantState(), ...restored };
    const nextController = createAssistantController((next) => {
      if (next.streaming && !view.streaming) recoverable = next.messages.at(-1)?.id;
      syncDraft(drafts, view, next);
      view = next;
      const { activeThreadId, activeThreadTitle, activeThreadCreatedAt, activePlaybookId, selectedModel, selectedRevision, messages, streaming } = next;
      const retained = streaming ? markInterruption(messages, "Response interrupted. Review the message before retrying.") : messages;
      setWinState(id, "assistant.conversation", {
        activeThreadId, activeThreadTitle, activeThreadCreatedAt, activePlaybookId, selectedModel, selectedRevision, messages: retained,
      });
    }, { restored, onModelRejected(id, prompt) {
      const key = chatKey(view.activeThreadId);
      if (role === "owner" && view.messages.at(-1)?.id === id) {
        recoverRejectedDraft(drafts, key, prompt, recoverable === id);
      }
      recoverable = undefined;
    } });
    controller = nextController;
    if (autoLoadModels) untrack(() => {
      void nextController.loadModels();
      void nextController.loadWorkspace();
    });
    const reloadModels = () => { if (autoLoadModels) void nextController.loadModels(); };
    window.addEventListener("mso:alfa-models", reloadModels);
    window.addEventListener("focus", reloadModels);
    return () => {
      window.removeEventListener("mso:alfa-models", reloadModels);
      window.removeEventListener("focus", reloadModels);
      nextController.dispose(); controller = undefined;
    };
  });

  $effect(() => {
    if (role === "owner") setWinState(winId, "assistant.drafts", $state.snapshot(drafts));
  });

  function submitDraft(payload: ComposerSubmission) {
    const key = draftKey;
    if (role !== "owner" || !controller?.submit(payload)) return false;
    if (payload.recipient.kind === "alfa") drafts[key] = "";
    messageId = null;
    if (!matchMedia("(pointer: coarse)").matches && document.hasFocus() && textareaEl?.isConnected
      && !textareaEl.closest("[inert]") && textareaEl.form?.contains(document.activeElement)) textareaEl.focus({ preventScroll: true });
    return true;
  }

  async function pickStarter(prompt: string) {
    page = "chat";
    const draft = drafts[draftKey] ?? "";
    drafts[draftKey] = draft.trim() ? `${draft}\n${prompt}` : prompt;
    if (compact) mobileInspector = historyPage = false;
    await tick();
    textareaEl?.focus();
  }

  $effect(() => {
    if (!panelOpen || role !== "owner") return;
    const panel = root?.querySelector<HTMLElement>(showInspector ? ".drawer-pane" : ".threads-pane");
    if (!panel) return;
    const frame = panel.closest(".win-frame");
    let release: (() => void) | undefined;
    const dismiss = () => {
      panel.removeAttribute("aria-modal");
      release?.();
      release = undefined;
    };
    const sync = () => {
      if (frame && !frame.matches('[data-focused="true"]:not([hidden])')) return dismiss();
      panel.setAttribute("aria-modal", "true");
      release ??= trapFocus(panel);
    };
    const observer = new MutationObserver(sync);
    if (frame) observer.observe(frame, { attributes: true, attributeFilter: ["data-focused", "hidden"] });
    sync();
    return () => { observer.disconnect(); dismiss(); };
  });

  async function togglePanel(history: boolean, open: boolean) {
    if (history) {
      if (overlayThreads) historyPage = open;
      else threadsPreference = open;
      if (open) mobileInspector = false;
    } else {
      if (compact) mobileInspector = open;
      else desktopInspector = open;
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
    // A hidden compact drawer must never keep trapping Tab behind Settings.
    historyPage = mobileInspector = false;
    const path = "/settings" + (new URLSearchParams(location.search).get("demo") === "1" ? "?demo=1" : "");
    history.pushState({ msoPath: "/settings", settingsSection: "models" }, "", path);
    dispatchEvent(new PopStateEvent("popstate", { state: { ...history.state, fromAlfa: winId } }));
  }

  function inspect(id: string) {
    messageId = id;
    tab = "summary";
    void togglePanel(false, true);
  }
  function selectPage(next: RoomPage) {
    page = next;
    historyPage = mobileInspector = false;
    void tick().then(() => root?.querySelector<HTMLElement>(".chat-header strong")?.focus());
  }
  function selectProfile(id: string | null) {
    controller?.selectProfile(id);
    if (!id) controller?.selectPlaybook(null);
    page = "chat";
    if (compact) mobileInspector = false;
    void tick().then(() => textareaEl?.focus());
  }
  async function openChat(id?: string) {
    if (id && view.activeThreadId !== id) await controller?.selectThread(id);
    if (id && view.activeThreadId !== id) return;
    if (!id) controller?.newChat();
    messageId = null;
    selectPage("chat");
    await tick();
    textareaEl?.focus();
  }
</script>

<section
  class="assistant-shell"
  data-window-layout={role === "owner" && showThreads && !overlayThreads ? "panel" : undefined}
  bind:clientWidth={paneWidth} bind:this={root}
  aria-label="Alfa Assistant"
  aria-busy={view.streaming || view.modelsLoading}
  data-assistant-streaming={view.streaming ? "true" : "false"}
>
  {#if role !== "owner"}
    <p class="feedback pending" role="status">Owner role is required to use Alfa Assistant.</p>
  {:else}
  <div class="cockpit-grid" class:compact class:overlayThreads class:has-threads={showThreads} class:has-inspector={showInspector}>
    {#if panelOpen}
      <button class="room-backdrop" type="button" tabindex="-1" aria-label="Close panel" onclick={() => togglePanel(!showInspector, false)}></button>
    {/if}
    {#if showThreads}
      <ThreadsSidebar compact={overlayThreads} {page} onPage={selectPage} onSettings={openSettings}
        inert={compact && showInspector} threads={view.threads} activeThreadId={view.activeThreadId}
        status={view.threadsStatus} note={view.threadsNote}
        onSelect={openChat} onNew={() => openChat()}
        onRename={(id, title) => void controller?.renameThread(id, title)}
        onReload={() => void controller?.loadThreads()}
        onDelete={async (id) => {
          if (!await controller?.deleteThread(id)) return false;
          delete drafts[chatKey(id)];
          delete drafts[rejectedKey(chatKey(id))];
          return true;
        }}
        onClose={() => togglePanel(true, false)}
      />
    {/if}

    <div class="chat-pane" class:entry-chat={page === "chat" && !view.messages.length} inert={panelOpen}>
      <ChatHeader title={page === "agents" ? "Agents" : page === "activity" ? "Activity history" : view.activeThreadTitle}
        {showThreads} {showInspector} busy={view.profilesStatus === "loading"} onRefresh={refresh}
        onHistory={() => togglePanel(true, true)} onNew={() => openChat()}
        onTools={() => togglePanel(false, !showInspector)}
      />
      {#if page === "agents"}
        <AgentBoard {view} onRefresh={refresh} onSelectProfile={selectProfile} onInspect={inspect} />
      {:else if page === "activity"}
        <ActivityHistory {view} onRefresh={refresh} onInspect={inspect} />
      {:else if controller}
        <RoomConversation {view} {controller} {draftKey} bind:draft={() => drafts[draftKey] ?? "", (value) => { recoverable = undefined; drafts[draftKey] = value; }} bind:textareaEl
          hasUnsent={!!drafts[rejectedKey(draftKey)]}
          restoreUnsent={() => {
            if (role !== "owner") return;
            recoverable = undefined;
            restoreRejectedDraft(drafts, draftKey);
            textareaEl?.focus();
          }}
          hidden={panelOpen} {openSettings} {pickStarter} {submitDraft} onInspect={inspect} />
      {/if}
    </div>

    {#if showInspector}
      <InspectorDrawer {compact} {view} {messageId} bind:tab onSelectProfile={selectProfile} onSelectPlaybook={(id) => controller?.selectPlaybook(id)}
        onPickStarter={pickStarter} onRefresh={refresh} onClose={() => togglePanel(false, false)} />
    {/if}
  </div>
  {/if}
</section>
