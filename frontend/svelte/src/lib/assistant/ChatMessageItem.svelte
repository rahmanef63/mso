<script lang="ts">
  import { onDestroy } from "svelte";
  import { formatRelativeTime } from "./assistant-presets";
  import type { AssistantMessage } from "./assistant-types";
  import MessageContent from "./MessageContent.svelte";

  let { msg, streaming, isLastAssistant, onRetry }: {
    msg: AssistantMessage;
    streaming: boolean;
    isLastAssistant: boolean;
    onRetry: () => void;
  } = $props();

  let copyLabel = $state("Copy");
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  onDestroy(() => clearTimeout(copyTimer));
  let senderLabel = $derived(msg.role === "user" ? "You" : msg.profileName ? `Alfa (${msg.profileName})` : "Alfa");
  let timeLabel = $derived(formatRelativeTime(msg.createdAt));
  let activitySummary = $derived.by(() => {
    if (msg.role !== "assistant") return null;
    const calls = msg.toolCalls ?? [];
    if (calls.length > 0) {
      const last = calls[calls.length - 1];
      const failed = calls.some((c) => c.status === "error");
      return {
        tone: failed ? "error" : streaming && isLastAssistant ? "running" : "done",
        text: calls.length === 1 ? `Tool: ${last.name}` : `${calls.length} tools (latest: ${last.name})`,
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

<article class={`chat-msg chat-${msg.role}`} data-role={msg.role}>
  <span class="sr-only">{senderLabel}</span>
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
      <MessageContent text={msg.text} />
    {:else}
      <p class="msg-user-text">{msg.text}</p>
    {/if}
  {/if}

  {#if msg.error}
    <div class="msg-error" role="alert">
      <span>{msg.error}</span>
      {#if isLastAssistant}
        <button type="button" disabled={streaming} onclick={onRetry}>Retry</button>
      {/if}
    </div>
  {/if}
  {#if msg.text}
    <footer class="msg-head">
      {#if msg.profileName}<span class="msg-sender">{msg.profileName}</span>{/if}
      {#if timeLabel}<span class="msg-time">{timeLabel}</span>{/if}
      <button type="button" class="msg-copy-btn" aria-live="polite" title={`Copy message from ${senderLabel}`} onclick={copyMessage}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <rect x="8" y="8" width="13" height="13" rx="3" /><path d="M5 16a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2" />
        </svg>
        <span class:sr-only={copyLabel === "Copy"}>{copyLabel}</span>
      </button>
    </footer>
  {/if}
</article>

<style>
  .chat-msg {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.35rem;
    color: var(--text);
    min-width: 0;
    max-width: 100%;
    line-height: 1.55;
  }
  .chat-user {
    align-self: flex-end;
    max-width: 80%;
    justify-items: end;
  }
  .chat-user .msg-user-text {
    padding: 0.65rem 1rem;
    border-radius: var(--feature-panel-radius);
    background: var(--fill);
  }
  .msg-head { display: flex; align-items: center; gap: 0.55rem; flex-wrap: wrap; }
  .msg-sender { font-weight: 600; color: var(--text); }
  .msg-time { font-size: 0.84em; color: var(--muted); }
  .msg-copy-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    min-width: var(--ui-control-height);
    font-size: 0.85em;
    padding: 0;
    color: var(--muted);
    background: transparent;
    min-height: var(--ui-control-height);
  }
  .msg-copy-btn:hover { background: var(--fill); }
  .activity-row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.3rem 0.55rem;
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    background: var(--surface);
    font-size: 0.78rem;
    color: var(--muted);
    min-width: 0;
  }
  .activity-row.tone-running { border-color: var(--warn); background: var(--warn-bg); color: var(--warn); }
  .activity-row.tone-done { border-color: var(--ok); background: var(--ok-bg); color: var(--ok); }
  .activity-row.tone-error { border-color: var(--danger); background: var(--danger-bg); color: var(--danger); }
  .activity-dot {
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 999px;
    background: currentColor;
    flex-shrink: 0;
  }
  .activity-label { min-width: 0; overflow-wrap: anywhere; }
  .reasoning-box {
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    padding: 0.35rem 0.6rem;
    background: var(--surface);
    min-width: 0;
  }
  .reasoning-box summary {
    cursor: pointer;
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--muted);
  }
  .reasoning-text {
    margin: 0.45rem 0 0;
    font-family: var(--font-mono);
    font-size: 0.78rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--muted);
  }
  .msg-user-text {
    margin: 0;
    color: var(--text);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .msg-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    flex-wrap: wrap;
    padding: 0.5rem 0.625rem;
    border-radius: var(--ui-control-radius);
    border: 1px solid var(--danger);
    background: var(--danger-bg);
    color: var(--danger);
    font-size: 0.85rem;
  }
</style>
