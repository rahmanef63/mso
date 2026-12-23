<script lang="ts">
  import "./ChatMessageItem.css";
  import { onDestroy } from "svelte";
  import AlfaMark from "./AlfaMark.svelte";
  import type { AssistantMessage } from "./assistant-types";
  import MessageContent from "./MessageContent.svelte";

  let { msg, streaming, isLastAssistant, onRetry, onInspect, onCheck, canRetry }: {
    msg: AssistantMessage;
    streaming: boolean;
    isLastAssistant: boolean;
    onRetry: () => void;
    onInspect: (id: string) => void;
    onCheck?: () => Promise<void>;
    canRetry: boolean;
  } = $props();

  let copyLabel = $state("Copy");
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  onDestroy(() => clearTimeout(copyTimer));
  let checking = $state(false);
  let senderLabel = $derived(msg.role === "user" ? "Owner" : msg.recipient?.label ?? msg.profileName ?? "AI Alfa");
  let timeLabel = $derived(msg.createdAt ? new Date(msg.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
  let directed = $derived(msg.recipient && msg.recipient.kind !== "alfa");
  let canShowReceipt = $derived(msg.role === "assistant" && directed);
  let receipt = $derived(canShowReceipt && msg.status ? msg.status : "");
  let inspectLabel = $derived((receipt ? receipt + " · " : "") + "Inspect message from " + senderLabel);
  async function checkTask() {
    if (!onCheck || checking) return;
    checking = true;
    try { await onCheck(); } finally { checking = false; }
  }
  let activitySummary = $derived.by(() => {
    if (msg.role !== "assistant") return null;
    const calls = msg.toolCalls ?? [];
    if (calls.length > 0) {
      const last = calls[calls.length - 1];
      const failed = calls.some((c) => c.status === "error");
      return {
        tone: failed ? "error" : streaming && isLastAssistant ? "running" : calls.every(c => c.status === "done") ? "done" : "neutral",
        text: calls.length === 1 ? `${last.status === "requested" ? "Requested" : "Tool"} · ${last.name}` : `${calls.length} tool events · ${last.name}`,
      };
    }
    if (streaming && isLastAssistant && !msg.error) {
      return { tone: "running", text: msg.text ? "Streaming response..." : "Working on response..." };
    }
    return null;
  });

  async function copyMessage() {
    if (!msg.text) return;
    try {
      await navigator.clipboard.writeText(msg.text);
      copyLabel = "Copied";
    } catch {
      copyLabel = "Copy failed";
    }
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copyLabel = "Copy"; }, 1800);
  }
</script>

<article class={`chat-msg chat-${msg.role}`} data-role={msg.role} class:peer={msg.recipient?.kind === "peer"}
  class:agent={msg.recipient?.kind === "agent"} class:note={msg.recipient?.kind === "owner"}>
  {#if activitySummary}
    <div class={`activity-row tone-${activitySummary.tone}`} role="status">
      <span class="activity-dot" aria-hidden="true"></span>
      <span class="activity-label">{activitySummary.text}</span>
    </div>
  {/if}

  {#if msg.reasoning}
    <details class="reasoning-box">
      <summary>Reasoning ({msg.reasoning.length} chars)</summary>
      <pre class="reasoning-text">{msg.reasoning}</pre>
    </details>
  {/if}

  {#if msg.text}
    {#if msg.role === "assistant"}
      <div class="bubble">
        {#if msg.recipient?.kind === "peer"}<p class="msg-user-text">{msg.text}</p>
        {:else}<MessageContent text={msg.text} />{/if}
      </div>
    {:else}
      <p class="msg-user-text">{msg.text}</p>
    {/if}
  {/if}

  {#if msg.error}
    <div class="msg-error" role="alert">
      <span>{msg.error}</span>
      {#if isLastAssistant && canRetry && !directed && !msg.profileName}
        <button type="button" disabled={streaming} onclick={onRetry}>Retry</button>
      {/if}
    </div>
  {/if}
  {#if msg.text || canShowReceipt || msg.error}
    <footer class="msg-head">
      <span class="speaker">
        {#if msg.role === "assistant" && !directed}<AlfaMark size={19} />{/if}
        {senderLabel}
      </span>
      {#if msg.role === "user" && directed}
        <span>{msg.recipient?.kind === "owner" ? "Note to self" : "to " + msg.recipient?.label}</span>
      {/if}
      {#if timeLabel}<span class="msg-time">{timeLabel}</span>{/if}
      <button type="button" class="inspect" aria-label={inspectLabel} title="Inspect this turn" onclick={() => onInspect(msg.id)}>
        {receipt}
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M12 11v6m0-11v2" />
        </svg>
      </button>
      {#if onCheck}
        <button type="button" class="task-check" disabled={checking || streaming} onclick={checkTask}>{checking ? "Checking…" : "Refresh task"}</button>
      {/if}
      {#if msg.text}
      <button type="button" class="msg-copy-btn" aria-live="polite" title={`Copy message from ${senderLabel}`} onclick={copyMessage}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <rect x="8" y="8" width="13" height="13" rx="3" /><path d="M5 16a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2" />
        </svg>
        <span class:sr-only={copyLabel === "Copy"}>{copyLabel}</span>
      </button>
      {/if}
    </footer>
  {/if}
</article>
