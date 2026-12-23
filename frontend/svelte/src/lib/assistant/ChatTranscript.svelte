<script lang="ts">
  import { assignmentCounts } from "./assistant-observations";
  import ChatMessageItem from "./ChatMessageItem.svelte";
  import type { AssistantMessage } from "./assistant-types";

  let { messages, streaming, thread, hidden, onRetry, onInspect, checkTask, canCheck, canRetry }: {
    messages: AssistantMessage[];
    streaming: boolean;
    thread: string | null;
    hidden: boolean;
    onRetry: () => void;
    onInspect: (id: string) => void;
    checkTask: (id: string) => Promise<void>;
    canCheck: (id: string) => boolean;
    canRetry: boolean;
  } = $props();

  let counts = $derived(assignmentCounts(messages));
  let lastAssignment = $derived(messages.findLast(m => m.role === "assistant" && ["agent", "peer"].includes(m.recipient?.kind ?? "")));
  function day(at?: number) {
    return at ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "";
  }
  let follow = $state(true);
  let log: HTMLDivElement;
  let height = $state(0);
  let lastPrompt = $derived(messages.findLast((message) => message.role === "user")?.id);

  $effect(() => {
    void thread;
    void lastPrompt;
    follow = true;
  });

  $effect(() => {
    void messages;
    // The phone keyboard and a growing composer shrink the log without a new message.
    void height;
    if (follow && !hidden) log.scrollTop = log.scrollHeight;
  });
</script>

<div bind:this={log} bind:clientHeight={height} class="chat-log" role="log" aria-live="polite" aria-label="Alfa Assistant conversation"
  onscroll={() => { if (!hidden) follow = log.scrollHeight - log.scrollTop - log.clientHeight < 50; }}>
  {#each messages as msg, idx (msg.id)}
    {#if msg.createdAt && (!idx || day(msg.createdAt) !== day(messages[idx - 1].createdAt))}
      <div class="day">{day(msg.createdAt)}</div>
    {/if}
    {#if counts.assignments && lastAssignment?.id === msg.id}
      <button class="reports" type="button" onclick={() => onInspect(msg.id)}>
        {counts.assignments} {counts.assignments === 1 ? "assignment" : "assignments"} ·
        {counts.reports} {counts.reports === 1 ? "report" : "reports"}
        <svg width="15" height="15" aria-hidden="true"><use href="#g-chevron-right" /></svg>
      </button>
    {/if}
    <ChatMessageItem {msg} {onInspect} {canRetry} onCheck={canCheck(msg.id) ? () => checkTask(msg.id) : undefined} {streaming} isLastAssistant={idx === messages.length - 1} {onRetry} />
  {/each}
</div>
{#if !follow}
  <button type="button" class="latest" aria-label="Jump to latest" title="Jump to latest" onclick={() => { follow = true; }}>
    <svg width="19" height="19" aria-hidden="true"><use href="#g-arrowup" /></svg>
  </button>
{/if}

<style>
  .day, .reports { display: flex; align-items: center; justify-content: center; gap: 0.625rem; font-size: 0.8rem; }
  .day { color: var(--muted); }
  .day::before, .day::after { content: ""; height: 1px; background: var(--border); flex: 1; }
  .reports { align-self: center; color: var(--text); border: 1px solid var(--border); padding-inline: 0.875rem; background: transparent; }
  .reports:hover { background: var(--fill); }
</style>
