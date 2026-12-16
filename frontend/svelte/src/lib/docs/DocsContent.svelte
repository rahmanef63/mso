<script lang="ts">
  import type { DocsGroup } from "./docs-sections.ts";

  let {
    groups, query, emptyMessage, changelog, onChange,
  }: {
    groups: readonly DocsGroup[];
    query: string;
    emptyMessage: string;
    changelog: boolean;
    onChange: (value: string) => void;
  } = $props();
</script>

<div class="docs-groups">
  {#if groups.length === 0}
    <p class="docs-note" role="status">{emptyMessage}</p>
  {:else}
    {#each groups as group}
      <article class="docs-card">
        <h3>{group.title}</h3>
        {#if changelog}
          <ul>
            {#each group.entries as entry}<li>{entry.title}</li>{/each}
          </ul>
        {:else}
          <dl>
            {#each group.entries as entry}
              <div class="docs-entry">
                <dt>{entry.title}</dt>
                <dd>{entry.body}</dd>
              </div>
            {/each}
          </dl>
        {/if}
      </article>
    {/each}
  {/if}
  {#if groups.length === 0 && query.trim()}
    <button type="button" class="docs-clear" onclick={() => onChange("")}>Clear search</button>
  {/if}
</div>

<style>
  .docs-groups { display: grid; gap: 0.625rem; min-width: 0; }
  .docs-note { overflow-wrap: anywhere; margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .docs-card { padding: var(--feature-padding, 0.875rem); border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.5rem); background: var(--feature-panel, var(--surface)); min-width: 0; }
  .docs-card h3 { margin: 0 0 0.5rem; font-size: 1.075em; color: var(--text); }
  ul { margin: 0; padding-inline-start: 1.375rem; overflow-wrap: anywhere; }
  li + li { margin-block-start: 0.375rem; }
  dl { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.5rem; margin: 0; }
  .docs-card .docs-entry { background: transparent; padding: 0; border: none; display: grid; gap: 0.125rem; min-width: 0; }
  .docs-card .docs-entry + .docs-entry { border-top: 1px solid var(--border); padding-top: var(--feature-gap, 0.625rem); border-radius: 0; }
  .docs-entry dt { text-transform: none; letter-spacing: normal; font-size: 1em; font-weight: 500; color: var(--text); overflow-wrap: anywhere; }
  .docs-entry dd { margin: 0; font-size: 1em; line-height: 1.5; color: var(--muted); overflow-wrap: anywhere; }
  .docs-clear { justify-self: start; font-size: 0.75rem; padding: 0.1875rem 0.5rem; }
</style>
