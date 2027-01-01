<script lang="ts">
  import type { Snippet } from "svelte";
  import FilesPopover from "./FilesPopover.svelte";

  let { label, children, view, iconOnly = false, disabled = false }: {
    label: string;
    children: Snippet;
    view?: { label: string; path: string };
    iconOnly?: boolean;
    disabled?: boolean;
  } = $props();

  const descriptionId = $props.id();
  let open = $state(false);
</script>

<button type="button" class="file-command" {disabled} title={view ? label + ": " + view.label : label}
  aria-label={label} aria-describedby={view ? descriptionId : undefined} aria-expanded={open}
  onclick={() => { open = !open; }}
  onkeydown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); open = true; } }}>
  {#if view}
    <span hidden id={descriptionId}>Current view: {view.label}</span>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={view.path}/></svg>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
  {:else if iconOnly}
    <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">
      <circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>
    </svg>
  {:else}
    {label}
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
  {/if}
</button>
{#if open}
  <FilesPopover {label} onClose={() => { open = false; }}>{@render children()}</FilesPopover>
{/if}
