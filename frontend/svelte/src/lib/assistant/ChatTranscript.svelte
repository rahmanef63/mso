<script lang="ts">
  import ChatMessageItem from "./ChatMessageItem.svelte";
  import type { AssistantMessage } from "./assistant-types";

  let { messages, streaming, thread, hidden, onRetry }: {
    messages: AssistantMessage[];
    streaming: boolean;
    thread: string | null;
    hidden: boolean;
    onRetry: () => void;
  } = $props();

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
    <ChatMessageItem {msg} {streaming} isLastAssistant={idx === messages.length - 1} {onRetry} />
  {/each}
</div>
{#if !follow}
  <button type="button" class="latest" aria-label="Jump to latest" title="Jump to latest" onclick={() => { follow = true; }}>
    <svg width="19" height="19" aria-hidden="true"><use href="#g-arrowup" /></svg>
  </button>
{/if}
