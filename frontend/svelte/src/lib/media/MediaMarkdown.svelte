<script lang="ts">
  import {
    parseMarkdown,
    type InlineSegment,
  } from "../assistant/markdown-blocks.ts";
  import { MAX_MEDIA_MARKDOWN_BLOCKS, budgetMarkdownBlocks } from "./media-markdown-budget.ts";

  // Reuses the vetted zero-HTML parser that already renders assistant messages:
  // blocks and inline segments are structured data, every node is a Svelte text
  // node, and links are shown as labels so the preview never creates a network
  // capable element. Images are not a block kind, so they stay literal text.
  let { source }: { source: string } = $props();

  let parsed = $derived(parseMarkdown(source));
  let budget = $derived(budgetMarkdownBlocks(parsed));
  let blocks = $derived(budget.blocks);
</script>

{#snippet inline(segments: InlineSegment[])}
  {#each segments as segment, idx (idx)}
    {#if segment.kind === "code"}<code>{segment.text}</code>
    {:else if segment.kind === "strong"}<strong>{segment.text}</strong>
    {:else if segment.kind === "em"}<em>{segment.text}</em>
    {:else if segment.kind === "link"}<span class="mv-md-link">{segment.label}</span>
    {:else}{segment.text}{/if}
  {/each}
{/snippet}

<div class="mv-markdown">
  {#each blocks as block, idx (idx)}
    {#if block.kind === "heading"}
      <p class={`mv-md-heading mv-md-h${block.level}`}>{@render inline(block.segments)}</p>
    {:else if block.kind === "code"}
      <pre class="mv-md-code"><code>{block.code}</code></pre>
    {:else if block.kind === "list"}
      {#if block.ordered}
        <ol class="mv-md-list">
          {#each block.items as item, itemIdx (itemIdx)}
            <li>{@render inline(item)}</li>
          {/each}
        </ol>
      {:else}
        <ul class="mv-md-list">
          {#each block.items as item, itemIdx (itemIdx)}
            <li>{@render inline(item)}</li>
          {/each}
        </ul>
      {/if}
    {:else if block.kind === "blockquote"}
      <blockquote class="mv-md-quote">{@render inline(block.segments)}</blockquote>
    {:else}
      <p class="mv-md-p">{@render inline(block.segments)}</p>
    {/if}
  {/each}
  {#if budget.truncated}
    <p class="mv-md-more">Showing the first {MAX_MEDIA_MARKDOWN_BLOCKS} blocks. Open the file in the Code Editor for the rest.</p>
  {/if}
</div>

<style>
  .mv-markdown {
    max-width: 100%;
    max-height: 26rem;
    overflow: auto;
    padding: 0.75rem 1rem;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
    color: var(--text);
    font-size: 0.875rem;
    line-height: 1.5;
    text-align: left;
  }
  .mv-markdown :global(code) {
    padding: 0 0.25rem;
    border-radius: var(--ui-control-radius);
    background: var(--panel);
    font-family: var(--font-mono);
    font-size: 0.8125rem;
  }
  .mv-markdown :global(.mv-md-heading) { margin: 0.5rem 0; font-weight: 600; }
  .mv-markdown :global(.mv-md-h1) { font-size: 1.15rem; }
  .mv-markdown :global(.mv-md-h2) { font-size: 1.05rem; }
  .mv-markdown :global(.mv-md-h3) { font-size: 0.95rem; }
  .mv-markdown :global(.mv-md-list) { margin: 0.5rem 0; padding-left: 1.25rem; }
  .mv-markdown :global(.mv-md-list li) { margin: 0.125rem 0; }
  .mv-markdown :global(.mv-md-quote) {
    margin: 0.5rem 0;
    padding-left: 0.75rem;
    border-left: 3px solid var(--border);
    color: var(--muted);
  }
  .mv-markdown :global(.mv-md-link) { text-decoration: underline; }
  .mv-markdown :global(.mv-md-p) { margin: 0.5rem 0; }
  .mv-markdown :global(.mv-md-code) {
    margin: 0.5rem 0;
    padding: 0.5rem 0.75rem;
    overflow: auto;
    border-radius: var(--feature-panel-radius);
    background: var(--panel);
    white-space: pre-wrap;
  }
  .mv-markdown :global(.mv-md-more) {
    margin: 0.75rem 0 0;
    padding-top: 0.5rem;
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 0.8125rem;
  }
</style>
