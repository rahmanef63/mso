<script lang="ts">
  import type { AssistantState } from "./assistant-types";
  import { confirmed, observedTurns, readState } from "./assistant-observations";
  import ObservationTime from "./ObservationTime.svelte";
  import ObservationState from "./ObservationState.svelte";

  let { view, messageId }: { view: AssistantState; messageId?: string | null } = $props();
  let turns = $derived(observedTurns(view.messages, view.streaming));
  let current = $derived(messageId ? turns.find(t => t.id === messageId || t.promptId === messageId) : turns.at(-1));
  let assignments = $derived(turns.filter(t => t.assignment));
  let items = $derived(current && !current.assignment && !current.note ? [...assignments, current] : assignments);
  let done = $derived(assignments.filter(t => t.status === "completed").length);
  let inspectingReply = $derived(!!messageId && !!current && current.id === messageId && current.promptId !== messageId);
  let author = $derived(inspectingReply ? current?.name : "Owner");
  let steps = $derived(assignments.flatMap(t => t.steps).filter(s => s.status !== "requested"));
  let complete = $derived(steps.filter(s => s.status === "completed").length);
  let profile = $derived(view.profilesStatus === "ready" && view.profiles.find(p => p.id === view.activeProfileId));
  let selected = $derived(profile ? [profile.model.provider, profile.model.model].filter(Boolean).join("/") : view.selectedModel);
</script>

<div class="work-inspector">
  {#if current}
    <div role="status"><ObservationState status={current.status} /></div>
    <dl>
      {#if messageId}<dt>Author</dt><dd>{author}</dd>{/if}
      <dt>{current.note ? "Note for" : "Recipient"}</dt><dd>{inspectingReply ? "Owner" : current.name}</dd>
      <dt>Sent</dt><dd><ObservationTime value={current.sent} /></dd>
      <dt>Updated</dt><dd><ObservationTime value={current.updated} /></dd>
      {#if current.assignment}
        <dt>Receipt</dt><dd>{current.taskId || "Not confirmed"}</dd>
      {/if}
      {#if current.model}<dt>Model</dt><dd>{current.model}</dd>{/if}
    </dl>
  {:else}
    <p role="status">{messageId ? "This message is no longer in the chat." : "Send a message to see its status here."}</p>
  {/if}

  <dl>
    {#if !current?.model}
      <dt>Selected model</dt><dd>{selected || (view.modelsLoading ? "Loading…" : "Not selected")}</dd>
    {/if}
    <dt>MCP catalog</dt>
    <dd>{#if view.toolsStatus === "ready"}
      {view.tools.length} {view.tools.length === 1 ? "tool" : "tools"}{view.toolsScope ? " · " + view.toolsScope + " ceiling" : ""}
    {:else}
      {readState(view.toolsStatus, "host tools")}
    {/if}</dd>
  </dl>

  {#if items.length}
    <div class="caption">
      <h4>{assignments.length ? "Chat assignments" : "This message"}</h4>
      {#if assignments.length}<strong>{assignments.length}</strong>{/if}
    </div>
    {#if assignments.length}
      <div class="step-count">Reported complete <strong>{done} / {assignments.length}</strong></div>
      <progress aria-label="Assignments reported complete" value={done} max={assignments.length}></progress>
    {/if}
    {#if steps.length}
      <div class="step-count">Reported steps complete <strong>{complete} / {steps.length}</strong></div>

    {/if}
    {#each [...items].reverse() as item (item.id)}
      <details open={item.id === current?.id}>
        <summary>
          <span class="top"><strong>{item.name}</strong><ObservationState status={item.status} /></span>
          <span class="brief">{item.prompt || "Original message unavailable"}</span>
          <ObservationTime value={item.updated ?? item.sent} />
        </summary>
        {#if item.id !== current?.id && item.taskId}<p>Receipt · {item.taskId}</p>{/if}
        {#if item.id !== current?.id && item.model}<p>Model · {item.model}</p>{/if}
        {#if item.steps.length}
          <h5>{item.steps.some(s => confirmed(s.status)) ? "Steps and tool evidence" : "Tool requests"}</h5>
          <ol>
            {#each item.steps as step}
              <li><span class="top"><code>{step.name}</code><ObservationState status={step.status} /></span></li>
            {/each}
          </ol>
        {/if}
        {#if item.response}<h5>Response</h5><div class="reply">{item.response}</div>{/if}
        {#if item.assignment && !item.steps.length}<p>No tool reports for this assignment.</p>{/if}
      </details>
    {/each}
  {/if}
</div>

<style>
  .work-inspector { min-width: 0; overflow-wrap: anywhere; padding: 0.35em; color: var(--text); }
  dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.8fr); margin: 0.65em 0; }
  .work-inspector dl { gap: 0.35em; }
  dt, dd, h5, p { font: inherit; font-size: 0.93em; text-transform: none; letter-spacing: inherit; margin: 0; color: var(--muted); }
  dd { text-align: end; color: var(--text); }
  .caption, .top, .step-count { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35em; justify-content: space-between; }
  .caption { border-top: var(--feature-rule); margin-block: 1em 0.75em; padding-top: 1em; }
  h4 { font-size: 1em; margin: 0; }
  .step-count { font-size: 0.9em; color: var(--muted); }
  progress { display: block; width: 100%; height: 0.55em; margin-block: 0.35em 1.1em; accent-color: var(--ok); }
  details { border-top: var(--feature-rule); padding: var(--feature-gap) 0; }
  summary { display: grid; gap: 0.32em; cursor: pointer; min-height: var(--ui-control-height); position: relative; padding-right: 1.1em; }
  summary::after { content: ""; position: absolute; right: 0.2em; top: 0.54em; width: 0.42em; height: 0.42em;
    border: solid var(--muted); border-width: 1px 1px 0 0; transform: rotate(45deg); }
  details[open] > summary::after { transform: rotate(135deg); }
  details:not([open]) .brief { overflow: hidden; display: -webkit-box; line-clamp: 2; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  p, h5 { margin: 0.8em 0 0.2em; }
  ol { padding-inline-start: 1.5em; margin: 0; }
  li { margin-bottom: 0.35em; }
  li::marker { color: var(--muted); }
  code { font: 0.94em var(--font-mono); }
  .reply { white-space: pre-wrap; }
</style>
