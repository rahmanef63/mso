<script lang="ts">
  import type { DocsGroup } from "./docs-sections.ts";

  let {
    groups, query, emptyMessage, onChange,
  }: {
    groups: readonly DocsGroup[];
    query: string;
    emptyMessage: string;
    onChange: (value: string) => void;
  } = $props();
</script>

<div class="docs-groups">
  {#if groups.length === 0}
    <p class="docs-note">{emptyMessage}</p>
  {:else}
    {#each groups as group (group.title)}
      <article class="docs-card">
        <h3>{group.title}</h3>
        <dl>
          {#each group.entries as entry, index (`${group.title}-${index}`)}
            <div class="docs-entry">
              <dt>{entry.title}</dt>
              {#if entry.body}<dd>{entry.body}</dd>{/if}
            </div>
          {/each}
        </dl>
      </article>
    {/each}
  {/if}
  {#if query.trim() && groups.length > 0}
    <p class="docs-note">Filtered by "{query.trim()}". Clear the search to see every entry.</p>
  {:else if onChange && groups.length === 0 && query.trim()}
    <button type="button" class="docs-clear" onclick={() => onChange("")}>Clear search</button>
  {/if}
</div>

<style>
  .docs-groups { display: grid; gap: 0.625rem; min-width: 0; }
  .docs-note { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .docs-card { padding: var(--feature-padding, 0.875rem); border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.5rem); background: var(--feature-panel, var(--surface)); min-width: 0; }
  .docs-card h3 { margin: 0 0 0.5rem; font-size: 0.8125rem; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); }
  dl { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.5rem; margin: 0; }
  .docs-card .docs-entry { background: transparent; padding: 0; border: none; display: grid; gap: 0.125rem; min-width: 0; }
  .docs-card .docs-entry + .docs-entry { border-top: 1px solid var(--border); padding-top: var(--feature-gap, 0.625rem); border-radius: 0; }
  .docs-entry dt { text-transform: none; letter-spacing: normal; font-size: 0.875rem; font-weight: 600; overflow-wrap: anywhere; }
  .docs-entry dd { margin: 0; font-size: 0.875rem; line-height: 1.5; color: var(--muted); overflow-wrap: anywhere; }
  .docs-clear { justify-self: start; font-size: 0.75rem; padding: 0.1875rem 0.5rem; }
</style>
