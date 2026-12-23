<script lang="ts">
  import "./ObservationPage.css";
  import type { AssistantState } from "./assistant-types";
  import { activityRows, observedTurns, readState } from "./assistant-observations";
  import ObservationControls from "./ObservationControls.svelte";
  import ObservationState from "./ObservationState.svelte";
  import ObservationTime from "./ObservationTime.svelte";

  let { view, onRefresh, onInspect }: {
    view: AssistantState; onRefresh?: () => void; onInspect?: (id: string) => void;
  } = $props();
  let workspace = $state(false);
  let events = $derived(activityRows(observedTurns(view.messages, view.streaming)));
  const labels = {
    assignment: "Assigned to", note: "Note for", message: "Message to",
    report: "Tool report from", tool: "Tool request from", reply: "Update from",
  };
</script>

<div class="observation-page" role="region" aria-label="Activity history">
  <div class="observation-content">
    <ObservationControls bind:workspace loading={view.sessionsStatus === "loading"} {onRefresh} />
    {#if workspace}
      {#if view.sessionsStatus !== "ready"}
        <p class="summary-line" role="status">{readState(view.sessionsStatus, "agent sessions")}</p>
      {:else if !view.sessions.length}
        <p class="empty-state" role="status">No recorded agent sessions.</p>
      {:else}
        <p class="summary-line">Recent agent sessions</p>
        <ul>
          {#each view.sessions as session (session.id)}
            <li>
              <div class="entry">
                <strong>{session.title || session.name || session.id}</strong>
                <ObservationTime value={session.updatedAt} />
              </div>
              <div class="session">
                {#if session.source}<span>{session.source}</span>{/if}
                {#if session.eventCount !== undefined}
                  <span>{session.eventCount} {session.eventCount === 1 ? "event" : "events"}</span>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    {:else if !events.length}
      <p class="empty-state" role="status">No activity yet. Messages and tool reports appear here as you chat.</p>
    {:else}
      <p class="summary-line">{view.activeThreadTitle || "This chat"} · {events.length} {events.length === 1 ? "event" : "events"}</p>
      {#each events as event (event.id)}
        {@const turn = event.turn}
        <details>
          <summary>
            <span class="agent-badge" aria-hidden="true">{Array.from(turn.name)[0]?.toUpperCase()}</span>
            <span class="event-title">{labels[event.kind]} <strong>{turn.name}</strong></span>
            <ObservationState status={event.status} />
            {#if event.at}<ObservationTime value={event.at} />{/if}
          </summary>
          <div class="history-detail">
            {#if turn.prompt && event.kind !== "message" && event.kind !== "assignment" && event.kind !== "note"}
              <details class="original">
                <summary>{turn.assignment ? "Original assignment" : "Original message"}</summary>
                <div class="body">{turn.prompt}</div>
              </details>
            {/if}
            {#if event.kind === "report" || event.kind === "tool"}
              <div>Tool · <code>{event.detail}</code></div>
            {:else if event.detail}<div class="body">{event.detail}</div>{/if}
            {#if turn.taskId}<div class="receipt">Receipt · {turn.taskId}</div>{/if}
            {#if onInspect}
              <button class="inline-action" type="button" onclick={() => onInspect?.(turn.id)}>Inspect exchange</button>
            {/if}
          </div>
        </details>
      {/each}
    {/if}
  </div>
</div>

<style>
  details, li { border-bottom: var(--feature-rule); }
  .entry, summary, .session { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5em; }
  .entry { justify-content: space-between; }
  summary {
    padding: 0.8em 1.75em 0.8em 0.6em;
    min-height: var(--ui-control-height);
    position: relative;
    cursor: pointer;
    border-radius: var(--ui-control-radius);
  }
  summary::after { content: ""; position: absolute; right: 0.75em; width: 0.4em; height: 0.4em;
    border: solid var(--muted); border-width: 1px 1px 0 0; transform: rotate(45deg); }
  details[open] > summary::after { transform: rotate(135deg); }
  details[open] > summary, summary:hover { background: var(--feature-panel); }
  .event-title { flex: 1 1 12em; }
  .history-detail { padding: var(--feature-gap) 0.65em var(--feature-gap) min(3em, 6cqi); }
  .original { border: 0; color: var(--muted); margin-bottom: 0.55em; font-size: 0.93em; }
  .original summary { padding-inline-start: 0; }
  .original .body { padding-block: 0.4em; }
  .body { white-space: pre-wrap; }
  .receipt, .session { color: var(--muted); font-size: 0.93em; margin-top: 0.4em; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { padding-block: var(--feature-gap); }
  @container observations (max-width: 32rem) {
    .event-title { flex-basis: calc(100% - 2.5em); }
  }
</style>
