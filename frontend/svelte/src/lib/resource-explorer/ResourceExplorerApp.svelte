<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import { onMount, tick } from "svelte";
  import { ApiError } from "../host-api.ts";
  import { readReportPreview, readResourceFile, readResources, resourceUrl, type Resource, type ResourceKind } from "./resources-api.ts";

  let q = $state(""), kind = $state<"" | ResourceKind>("");
  let filters = $state({ q: "", kind: "" as "" | ResourceKind });
  let resources = $state<Resource[]>([]), nextBefore = $state<string>();
  let selected = $state<Resource | null>(null), report = $state<{ text: string; truncated: boolean } | null>(null);
  let error = $state(""), previewError = $state(""), unavailable = $state(0), loading = $state(false);
  let previewClose = $state<HTMLButtonElement>();
  let searchInput = $state<HTMLInputElement>();
  let source: HTMLButtonElement | undefined;
  let downloading = $state(false), missing = $state(false);
  let listRequest: AbortController | undefined, previewRequest: AbortController | undefined;
  let downloadRequest: AbortController | undefined;
  const message = (cause: unknown) => cause instanceof Error ? cause.message : "Explorer is unavailable.";

  async function load(before?: string, search = false) {
    listRequest?.abort();
    const request = listRequest = new AbortController();
    if (search) {
      filters = { q, kind };
      nextBefore = undefined;
      resources = [];
      closePreview();
    }
    loading = true; error = "";
    try {
      const page = await readResources({ ...filters, before }, request.signal);
      if (request.signal.aborted) return;
      resources = before ? [...new Map([...resources, ...page.resources].map(row => [row.id, row])).values()] : page.resources;
      unavailable = (before ? unavailable : 0) + page.unavailableSources;
      nextBefore = page.nextBefore;
      if (!before && selected) {
        const replacement = page.resources.find(row => row.id === selected?.id);
        if (replacement) selected = replacement;
        else closePreview();
      }
    } catch (cause) { if (!request.signal.aborted) error = message(cause); }
    finally { if (!request.signal.aborted) loading = false; }
  }

  function closePreview() {
    previewRequest?.abort(); downloadRequest?.abort(); downloading = false;
    selected = null; report = null; previewError = ""; missing = false;
  }

  // A removed artifact answers 404; keep that distinguishable so the preview can offer recovery
  // instead of presenting the entry as if it still existed.
  function fail(cause: unknown) {
    previewError = message(cause);
    missing = cause instanceof ApiError && (cause.status === 404);
  }

  async function open(row: Resource, origin: HTMLButtonElement) {
    source = origin;
    closePreview();
    selected = row;
    void tick().then(() => previewClose?.focus());
    if (row.kind !== "report") return;
    const request = previewRequest = new AbortController();
    try {
      const next = await readReportPreview(row, request.signal);
      if (!request.signal.aborted) report = next;
    } catch (cause) { if (!request.signal.aborted) fail(cause); }
  }

  async function download(row: Resource) {
    if (downloading) return;
    downloading = true; previewError = "";
    const request = downloadRequest = new AbortController();
    try {
      const blob = await readResourceFile(row, request.signal);
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(blob), anchor = document.createElement("a");
      anchor.href = url; anchor.download = row.filename; anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) { if (!request.signal.aborted) fail(cause); }
    finally { if (!request.signal.aborted) downloading = false; }
  }

  onMount(() => { void load(); return () => { listRequest?.abort(); previewRequest?.abort(); downloadRequest?.abort(); }; });
</script>

<section class="explorer" aria-label="Explorer">
  <header class="feature-header">
    <h2 class="app-title">Explorer</h2>
    {#if !error && !loading}<span>{resources.length} {resources.length === 1 ? "resource" : "resources"}</span>{/if}
    <button type="button" disabled={loading} onclick={() => void load()}>Refresh</button>
  </header>
  <div class="explorer-content">
    <form class="resource-search field" onsubmit={event => { event.preventDefault(); void load(undefined, true); }}>
        <label>Search resources <input type="search" bind:this={searchInput} bind:value={q} maxlength="160" placeholder="Project, file, or session" /></label>
      <label>Resource type
        <select bind:value={kind}>
          <option value="">All resources</option><option value="report">Reports</option><option value="screenshot">Screenshots</option>
        </select>
      </label>
      <button type="submit" class="primary">Search</button>
    </form>
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
    {#if unavailable && !error}<p role="status">Some sessions could not be read ({unavailable}).</p>{/if}
    {#if loading}<p role="status">Loading resources…</p>
    {:else if !error && !resources.length}
      {#if filters.q || filters.kind}
        <NoMatches message={nextBefore ? "No matching resources in these sessions. Search older sessions below." : "No matching resources."}
          reset={() => { q = ""; kind = ""; void load(undefined, true); }} />
      {:else}
        <p>{nextBefore ? "No matching resources in these sessions. Search older sessions below." : "No resources yet. Save a workflow report or register a session artifact to see it here."}</p>
      {/if}
    {/if}
    <div class="resource-grid">
      {#if resources.length}
        <ul class="utility-group" aria-label="Resources">
          {#each resources as row (row.id)}
            <li>
              <button type="button" class="resource" aria-pressed={selected?.id === row.id} onclick={(event) => void open(row, event.currentTarget)}>
                <strong>{row.feature}</strong>
                <span>{row.project} · {row.kind === "report" ? "Report" : "Screenshot"} · {row.source.toUpperCase()}</span>
                <small>{row.sessionTitle} · {new Date(row.createdAt).toLocaleString()}</small>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      {#if selected}
        {@const row = selected}
        <aside aria-label="Resource preview" class="resource-preview">
          <div class="preview-heading">
            <h3>{row.feature}</h3>
            <button type="button" bind:this={previewClose}
              onclick={async () => { closePreview(); await tick(); (source?.isConnected ? source : searchInput)?.focus(); }}>Close preview</button>
          </div>
          <p>{row.filename}</p>
          <p>{row.sessionTitle} · {Math.max(1, Math.round(row.bytes / 1024))} KB</p>
          <a class="download" href={resourceUrl(row, false)} download={row.filename} aria-disabled={downloading}
            onclick={(event) => { event.preventDefault(); void download(row); }}>
            {downloading ? "Downloading…" : "Download"}
          </a>
          {#if previewError}
            <p class="feedback error" role="alert">{previewError}</p>
            {#if missing}<p class="recover">This entry is stale. Refresh the list to drop it, or search again.</p>{/if}
            <button type="button" onclick={() => { closePreview(); searchInput?.focus(); void load(); }}>Refresh list</button>
          {:else if row.kind === "screenshot"}
            {#key row.id}
              <img src={resourceUrl(row, true)} alt={`Screenshot from ${row.sessionTitle}`} onerror={() => { previewError = "Screenshot preview is unavailable."; }} />
            {/key}
          {:else if report}
            <pre>{report.text}</pre>
            {#if report.truncated}<p>Download the report to read the complete result.</p>{/if}
          {:else}<p role="status">Loading preview…</p>{/if}
        </aside>
      {/if}
    </div>
    {#if nextBefore}<button type="button" disabled={loading} onclick={() => void load(nextBefore)}>Search older sessions</button>{/if}
  </div>
</section>

<style>
  .explorer { height: 100%; min-height: 0; display: flex; flex-direction: column; }
  .explorer-content { overflow: auto; padding-block: var(--feature-gap, 0.75rem); }
  .resource-search label { font-size: var(--feature-type, 0.875rem); font-weight: 600; }
  .resource-search label:nth-child(2) { flex: 0 1 auto; }
  .resource strong { overflow-wrap: anywhere; }
  .resource span, .resource small, .resource-preview p { font-size: 0.8125rem; }
  .resource-preview p { margin-block: 0.35rem; }
  .resource-preview pre { padding: 0.75rem; background: var(--surface); border-radius: var(--ui-control-radius, 0.5rem); }
  .download { display: inline-flex; align-items: center; min-height: var(--ui-control-height); }
  @container feature (max-width: 40rem) {
    .resource-search label:first-child { flex-basis: 100%; }
    .resource-search label:nth-child(2) { flex: 1 1 11rem; }
    .resource-search button { flex: 1 1 auto; }
    .resource-preview { grid-row: 1; }
  }
  .resource-search { display: flex; align-items: end; flex-wrap: wrap; gap: 0.65rem; margin-bottom: 0.85rem; }
  label { display: grid; min-width: 0; gap: 0.35rem; }
  label:first-child { flex: 1 1 12rem; }
  input, select { width: 100%; min-width: 0; }
  .resource-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 0.75rem; margin-bottom: 0.75rem; }
  ul { display: grid; align-content: start; gap: 0.4rem; list-style: none; margin: 0; padding: 0; min-width: 0; }
  .resource { width: 100%; background: transparent; border: none; font-size: inherit; display: grid; gap: 0.25rem; text-align: start; white-space: normal; padding: 0.6rem; overflow-wrap: anywhere; }
  .resource:hover { background: var(--fill); }
  .resource[aria-pressed="true"] { background: color-mix(in srgb, var(--accent) 10%, transparent); outline: 2px solid var(--accent); outline-offset: -2px; }
  small, span, p { color: var(--muted); }
  .resource-preview { border: 1px solid var(--border); border-radius: var(--feature-panel-radius); padding: 0.8rem; min-width: 0; overflow-wrap: anywhere; }
  .preview-heading { display: flex; justify-content: space-between; flex-wrap: wrap; align-items: center; gap: 0.45rem; }
  h3 { margin: 0; }
  img { display: block; max-width: 100%; max-height: 55dvh; object-fit: contain; margin-top: 0.65rem; }
  pre { max-height: 32dvh; overflow: auto; white-space: pre-wrap; }
  .download { justify-self: start; color: var(--feature-action); font-weight: 600; }
  .recover { margin: 0.35rem 0; }
  .resource-preview .feedback { margin: 0.5rem 0; }
  @container feature (max-width: 40rem) {
    .resource-grid { grid-template-columns: minmax(0, 1fr); }
    .explorer { height: auto; overflow: visible; }
    .explorer-content { overflow: visible; }
  }
  button, a.download, input, select { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, a.download, input, select):focus-visible {
    outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset);
  }
</style>
