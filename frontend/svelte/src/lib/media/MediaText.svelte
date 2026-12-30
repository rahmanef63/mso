<script lang="ts">
  import { readPreviewText, MAX_PREVIEW_BYTES } from "./media-text-transport.ts";
  import { MAX_CSV_ROWS, parseCsvPreview } from "./media-csv.ts";
  import MediaMarkdown from "./MediaMarkdown.svelte";
  import type { MediaKind } from "./media-api.ts";
  import { fileNameOf } from "./media-format.ts";

  // v1 fetched the bytes for text, Markdown, CSV/TSV and HTML instead of pointing
  // an element at /api/v1/fs/raw. HTML stays source-only here: an iframe sandbox
  // still lets subresources load over the network, and this repository has no
  // vetted offline HTML renderer, so a file preview must not fetch anything.
  let { path, kind }: { path: string; kind: MediaKind } = $props();

  const MAX_KIB = Math.round(MAX_PREVIEW_BYTES / 1024);

  type State =
    | { status: "loading" }
    | { status: "ready"; text: string; truncated: boolean }
    | { status: "error"; message: string };

  let state = $state<State>({ status: "loading" });

  let csv = $derived.by(() => {
    if (state.status !== "ready" || kind !== "csv") return null;
    const separator = fileNameOf(path).toLowerCase().endsWith(".tsv") ? "\t" as const : "," as const;
    return parseCsvPreview(state.text, separator, state.truncated);
  });

  $effect(() => {
    const current = path;
    const ctrl = new AbortController();
    state = { status: "loading" };
    void readPreviewText(current, ctrl.signal)
      .then(({ text, truncated }) => {
        if (ctrl.signal.aborted) return;
        state = { status: "ready", text, truncated };
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        state = {
          status: "error",
          message: error instanceof Error ? error.message : "Could not read this file.",
        };
      });
    return () => ctrl.abort();
  });
</script>

{#if state.status === "loading"}
  <p class="feedback pending" role="status">Loading {fileNameOf(path)}...</p>
{:else if state.status === "error"}
  <p class="feedback error" role="alert">{state.message}</p>
{:else if csv}
  <div class="mv-table-wrap">
    <table class="mv-table">
      <tbody>
        {#each csv.rows as cells, r (r)}
          <tr class:mv-head={r === 0}>
            {#each cells as value, c (c)}
              <td title={value}>{value}</td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{:else if kind === "markdown"}
  <MediaMarkdown source={state.text} />
{:else}
  {#if kind === "html"}
    <p class="mv-caption">Showing HTML source. The viewer never renders it, so no remote resource is loaded.</p>
  {/if}
  <pre class="mv-text"><code>{state.text}</code></pre>
{/if}

{#if csv?.truncated}
  <p class="mv-caption">Showing the first {MAX_CSV_ROWS} rows. Open the file in the Code Editor for the rest.</p>
{/if}

{#if state.status === "ready" && state.truncated}
  <p class="mv-caption">Showing the first {MAX_KIB} KiB of {fileNameOf(path)}.</p>
{/if}

<style>
  .mv-text {
    margin: 0;
    padding: 0.75rem 1rem;
    max-width: 100%;
    max-height: 26rem;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
    color: var(--text);
    font-size: 0.8125rem;
    text-align: left;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .mv-caption { margin: 0.5rem 0 0; font-size: 0.8125rem; color: var(--muted); }
  .mv-table-wrap {
    max-width: 100%;
    max-height: 26rem;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
  }
  .mv-table { border-collapse: collapse; font-size: 0.75rem; color: var(--text); }
  .mv-table td {
    max-width: 28ch;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0.25rem 0.5rem;
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    text-align: left;
  }
  .mv-table tr.mv-head td { position: sticky; top: 0; background: var(--panel); font-weight: 600; }
  .mv-table tr:nth-child(even) td { background: var(--surface); }
</style>
