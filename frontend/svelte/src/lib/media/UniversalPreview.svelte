<script lang="ts">
  import { detectShellBridge, resolveApiUrl } from "../shell-bridge.ts";
  import { resolveRawMediaUrl } from "./media-api.ts";
  import { formatBytes, fileNameOf } from "./media-format.ts";
  import {
    buildAgentRevisionPrompt,
    buildPreviewArtifactUrl,
    cancelArtCraftJob,
    fetchArtCraftJob,
    fetchUniversalPreview,
    type ArtCraftArtifactRef,
    type UniversalPreviewPayload,
  } from "./universal-preview-api.ts";
  import {
    formatMemoryBrief,
    formatPreviewStatus,
    paginateTableRows,
    sanitizePreviewSvg,
  } from "./universal-preview-sanitize.ts";

  let {
    path,
    projectId = "",
    tenantId = "",
    rawSourceUrl,
    onRequestAgentRevision,
  }: {
    path: string;
    projectId?: string;
    tenantId?: string;
    rawSourceUrl?: string;
    onRequestAgentRevision?: (
      prompt: string,
      context: { path: string; appId: string | null; revisionId?: string },
    ) => void;
  } = $props();

  const TEXT_PREVIEW_MAX_CHARS = 120_000;
  const bridge = detectShellBridge();

  let payload = $state<UniversalPreviewPayload | null>(null);
  let loading = $state(false);
  let requestError = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let busyAction = $state<"generate" | "cancel" | null>(null);
  let liveProgress = $state<number | null>(null);
  let jobMemory = $state<{ peakMiB?: number; limitMiB?: number; mechanism?: string } | null>(null);
  let zoomed = $state(false);
  let naturalSize = $state<{ width: number; height: number } | null>(null);
  let pageIndex = $state(0);
  let showSvgSource = $state(false);
  let tablePage = $state(1);
  let pageSize = $state(25);
  let selectedRevisionId = $state<string | null>(null);
  let activeRevisionId = $state<string | null>(null);
  let revisionInstruction = $state("");
  let revisionFeedback = $state<string | null>(null);
  let lastPrompt = $state<string | null>(null);

  let controller: AbortController | undefined;
  let generation = 0;

  async function load(generate: boolean, revision?: string | null) {
    const currentPath = path.trim();
    const currentProject = projectId.trim();
    const currentTenant = tenantId.trim();
    const run = ++generation;
    controller?.abort();
    const ctrl = (controller = new AbortController());
    actionError = null;
    if (!currentPath) {
      payload = null;
      loading = false;
      requestError = "A file path is required to load a preview.";
      return;
    }
    loading = true;
    requestError = null;
    try {
      const result = await fetchUniversalPreview({
        path: currentPath,
        projectId: currentProject || undefined,
        tenantId: currentTenant || undefined,
        generate,
        revision: revision ?? undefined,
        signal: ctrl.signal,
        bridge,
      });
      if (run !== generation || ctrl.signal.aborted) return;
      payload = result;
      liveProgress = typeof result.progress === "number" ? result.progress : null;
      jobMemory = null;
      pageIndex = 0;
      tablePage = 1;
      naturalSize = null;
      showSvgSource = false;
      zoomed = false;
      if (revision && result.revisions.some((item) => item.revisionId === revision)) {
        selectedRevisionId = revision;
      } else if (result.revisions.length > 0
          && !result.revisions.some((item) => item.revisionId === selectedRevisionId)) {
        selectedRevisionId = result.revisions[0].revisionId;
      }
    } catch (error) {
      if (run !== generation || ctrl.signal.aborted) return;
      payload = null;
      requestError = error instanceof Error ? error.message : "The preview request failed.";
    } finally {
      if (run === generation && !ctrl.signal.aborted) loading = false;
    }
  }

  $effect(() => {
    const currentPath = path;
    const currentProject = projectId;
    const currentTenant = tenantId;
    activeRevisionId = null;
    selectedRevisionId = null;
    revisionFeedback = null;
    lastPrompt = null;
    jobMemory = null;
    payload = null;
    liveProgress = null;
    actionError = null;
    if (!currentPath.trim()) {
      controller?.abort();
      generation += 1;
      payload = null;
      loading = false;
      requestError = "A file path is required to load a preview.";
      return;
    }
    void load(false, null);
    return () => { controller?.abort(); };
  });

  $effect(() => {
    const current = payload;
    if (!current || !current.jobId) return;
    if (current.status !== "running" && current.status !== "queued") return;
    const jobId = current.jobId;
    const activeRun = generation;
    const pollController = new AbortController();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const job = await fetchArtCraftJob(jobId, { signal: pollController.signal, bridge });
        if (stopped || activeRun !== generation) return;
        liveProgress = job.progress;
        jobMemory = job.memory ?? null;
        if (job.status !== "queued" && job.status !== "running") {
          void load(false, activeRevisionId);
          return;
        }
      } catch {
        if (stopped || activeRun !== generation) return;
      }
      if (!stopped && activeRun === generation) {
        timer = setTimeout(() => { void poll(); }, 1500);
      }
    };
    timer = setTimeout(() => { void poll(); }, 600);
    return () => {
      stopped = true;
      pollController.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  });

  let sourceHref = $derived.by<string | null>(() => {
    if (rawSourceUrl?.trim()) return rawSourceUrl.trim();
    if (!path.trim()) return null;
    try {
      return resolveRawMediaUrl(path.trim(), bridge);
    } catch {
      return null;
    }
  });

  function authorizedArtifactUrl(artifact: ArtCraftArtifactRef | null | undefined): string | null {
    if (!artifact) return null;
    const raw = artifact.artifactUrl?.trim();
    if (raw) {
      if (raw.startsWith("/api/")) {
        try {
          return resolveApiUrl(raw, bridge);
        } catch {
          return null;
        }
      }
      if (/^https?:\/\//i.test(raw)) return raw;
    }
    if (!payload) return null;
    const tenant = payload.tenantId || tenantId.trim();
    const project = payload.projectId || projectId.trim();
    if (tenant && project && payload.cacheKey && artifact.fileName) {
      try {
        return buildPreviewArtifactUrl(
          { tenantId: tenant, projectId: project, key: payload.cacheKey, file: artifact.fileName },
          bridge,
        );
      } catch {
        return null;
      }
    }
    return null;
  }

  let primaryArtifact = $derived.by<ArtCraftArtifactRef | null>(() => {
    if (!payload || payload.artifacts.length === 0) return null;
    const matched = payload.artifacts.find((item) => item.kind === payload?.kind);
    return matched ?? payload.artifacts[0];
  });

  let primaryUrl = $derived.by<string | null>(() => authorizedArtifactUrl(primaryArtifact));

  let engineLabel = $derived.by(() => {
    if (!payload) return "";
    if (payload.engine === "pure-code") return "Pure code";
    const version = payload.toolVersion ? ` ${payload.toolVersion}` : "";
    return `${payload.appId ?? "ArtCraft"}${version}`;
  });

  let progressValue = $derived.by(() => {
    const raw = liveProgress ?? payload?.progress ?? 0;
    if (!Number.isFinite(raw)) return 0;
    return Math.min(100, Math.max(0, Math.round(raw)));
  });

  let dimensionsLabel = $derived.by(() => {
    if (naturalSize) return `${naturalSize.width} x ${naturalSize.height} px`;
    if (primaryArtifact?.width && primaryArtifact.height) {
      return `${primaryArtifact.width} x ${primaryArtifact.height} px`;
    }
    return "";
  });

  let sanitizedSvg = $derived.by(() => sanitizePreviewSvg(payload?.sanitizedSvg ?? ""));
  let svgHref = $derived.by<string | null>(() => {
    if (!sanitizedSvg) return null;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sanitizedSvg)}`;
  });

  let pageArtifacts = $derived.by<ArtCraftArtifactRef[]>(() => {
    if (!payload) return [];
    const filtered = payload.artifacts.filter((item) =>
      item.kind === "pdf-pages" || item.kind === "slides" || item.kind === "image");
    return filtered.length > 0 ? filtered : payload.artifacts;
  });
  let safePageIndex = $derived.by(() => {
    if (pageArtifacts.length === 0) return 0;
    return Math.min(Math.max(0, pageIndex), pageArtifacts.length - 1);
  });
  let currentPageArtifact = $derived.by<ArtCraftArtifactRef | null>(
    () => pageArtifacts[safePageIndex] ?? null,
  );
  let currentPageUrl = $derived.by<string | null>(() => authorizedArtifactUrl(currentPageArtifact));

  let mediaArtifact = $derived.by<ArtCraftArtifactRef | null>(() => {
    if (!payload) return null;
    const exact = payload.artifacts.find((item) => item.kind === payload?.kind);
    if (exact) return exact;
    const prefix = payload.kind === "audio" ? "audio/" : "video/";
    const byMime = payload.artifacts.find((item) => item.mimeType.startsWith(prefix));
    return byMime ?? primaryArtifact;
  });
  let mediaUrl = $derived.by<string | null>(() => authorizedArtifactUrl(mediaArtifact));
  let posterUrl = $derived.by<string | null>(() => {
    if (!payload) return null;
    const poster = payload.artifacts.find((item) => item.kind === "image" || /poster/i.test(item.fileName));
    return authorizedArtifactUrl(poster);
  });

  let tableColumns = $derived(payload?.table?.columns ?? []);
  let tableRows = $derived(payload?.table?.rows ?? []);
  let tableTotalRows = $derived(payload?.table?.totalRows ?? tableRows.length);
  let tableTruncated = $derived(Boolean(payload?.table?.truncated) || tableTotalRows > tableRows.length);
  let pagedTable = $derived(paginateTableRows(tableRows, tablePage, pageSize));

  let selectedRevision = $derived.by(() => {
    if (!payload || !selectedRevisionId) return null;
    return payload.revisions.find((item) => item.revisionId === selectedRevisionId) ?? null;
  });

  let boundedText = $derived.by(() => {
    const raw = payload?.textPreview ?? "";
    if (raw.length <= TEXT_PREVIEW_MAX_CHARS) return raw;
    return `${raw.slice(0, TEXT_PREVIEW_MAX_CHARS)}\n[Preview truncated at ${TEXT_PREVIEW_MAX_CHARS} characters]`;
  });

  function generate() {
    if (busyAction) return;
    busyAction = "generate";
    actionError = null;
    void load(true, activeRevisionId).finally(() => {
      if (busyAction === "generate") busyAction = null;
    });
  }

  function retry() {
    void load(false, activeRevisionId);
  }

  async function cancelJob() {
    const jobId = payload?.jobId;
    if (!jobId || busyAction) return;
    busyAction = "cancel";
    actionError = null;
    try {
      const result = await cancelArtCraftJob(jobId, { bridge });
      if (!result.cancelled && !result.job) actionError = "The preview job is no longer active.";
      await load(false, activeRevisionId);
    } catch (error) {
      actionError = error instanceof Error ? error.message : "Could not cancel the preview job.";
    } finally {
      if (busyAction === "cancel") busyAction = null;
    }
  }

  function previewRevision(revisionId: string) {
    activeRevisionId = revisionId;
    selectedRevisionId = revisionId;
    void load(false, revisionId);
  }

  function previewSourceRevision() {
    activeRevisionId = null;
    void load(false, null);
  }

  function previewSelectedRevision() {
    if (selectedRevision) previewRevision(selectedRevision.revisionId);
  }

  async function requestAgentRevision() {
    if (!payload) return;
    const revisionId = selectedRevision?.revisionId ?? activeRevisionId ?? payload.revisions[0]?.revisionId;
    const sourcePath = payload.sourcePath || path.trim();
    const prompt = buildAgentRevisionPrompt({
      sourcePath,
      appId: payload.appId,
      revisionId,
      instruction: revisionInstruction.trim() || undefined,
    });
    lastPrompt = prompt;
    revisionFeedback = null;
    const context: { path: string; appId: string | null; revisionId?: string } = {
      path: sourcePath,
      appId: payload.appId,
    };
    if (revisionId) context.revisionId = revisionId;
    if (onRequestAgentRevision) {
      onRequestAgentRevision(prompt, context);
      revisionFeedback = "Revision request sent to your MSO Agent.";
      return;
    }
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(prompt);
        revisionFeedback = "Revision prompt copied to your clipboard.";
        return;
      }
    } catch {
      // Fall through to the manual copy fallback below.
    }
    revisionFeedback = "Clipboard access is unavailable. Select the prompt below to copy it manually.";
  }

  function stepPage(delta: number) {
    if (pageArtifacts.length === 0) return;
    pageIndex = Math.min(pageArtifacts.length - 1, Math.max(0, safePageIndex + delta));
  }

  function onStageKeydown(event: KeyboardEvent) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
      return;
    }
    event.preventDefault();
    stepPage(event.key === "ArrowLeft" ? -1 : 1);
  }
</script>

<section class="up-root" aria-label="Universal preview" data-preview-kind={payload?.kind ?? "loading"}>
  <header class="up-header">
    <div class="up-header-row">
      <div class="up-badges">
        {#if payload}
          <span class="up-badge up-engine">{engineLabel}</span>
          <span
            class="up-badge"
            class:up-ok={payload.status === "ready"}
            class:up-warn={payload.status === "queued" || payload.status === "running"}
            class:up-danger={payload.status === "error" || payload.status === "unavailable"}
          >{formatPreviewStatus(payload.status, payload.cached)}</span>
        {:else if loading}
          <span class="up-badge">Loading</span>
        {/if}
      </div>
      <div class="up-actions">
        {#if payload && (payload.status === "queued" || payload.status === "running") && payload.jobId}
          <button type="button" class="up-btn up-danger" onclick={cancelJob} disabled={busyAction !== null}>
            {busyAction === "cancel" ? "Cancelling..." : "Cancel"}
          </button>
        {/if}
        {#if payload && (payload.status === "unavailable" || payload.status === "error" || !payload.cached)}
          <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null || loading}>
            {busyAction === "generate" ? "Generating..." : "Generate preview"}
          </button>
        {/if}
        {#if sourceHref}
          <a class="up-btn" href={sourceHref} download={fileNameOf(path) || undefined}>Download source</a>
        {/if}
        {#if primaryUrl}
          <a class="up-btn" href={primaryUrl} download={primaryArtifact?.fileName || fileNameOf(path) || undefined}>Download result</a>
        {/if}
      </div>
    </div>
    {#if payload}
      <div class="up-meta">
        <code>{payload.sourcePath || path}</code>
        <span>{formatBytes(payload.sourceSizeBytes)}</span>
        {#if payload.reason}<span>{payload.reason}</span>{/if}
        {#if jobMemory}<span>{formatMemoryBrief(jobMemory)}</span>{/if}
      </div>
      {#if payload.status === "running" || payload.status === "queued"}
        <div class="up-progress-wrap">
          <div
            class="up-progress"
            role="progressbar"
            aria-label="Preview progress"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow={progressValue}
          >
            <div class="up-progress-fill" style={`width: ${progressValue}%`}></div>
          </div>
          <span class="up-progress-text">{progressValue}%</span>
        </div>
      {/if}
    {/if}
  </header>

  {#if actionError}
    <p class="up-feedback up-danger-feedback" role="alert">{actionError}</p>
  {/if}

  <div class="up-stage">
    {#if loading && !payload}
      <div class="up-state" role="status">Loading preview...</div>
    {:else if requestError}
      <div class="up-state up-error-state" role="alert">
        <strong>Preview failed</strong>
        <p>{requestError}</p>
        <button type="button" class="up-btn up-primary" onclick={retry}>Retry</button>
      </div>
    {:else if !payload}
      <div class="up-state">
        <p>No preview loaded.</p>
      </div>
    {:else if payload.status === "error"}
      <div class="up-state up-error-state" role="alert">
        <strong>Preview error</strong>
        <p>{payload.error || payload.reason || "The preview could not be generated."}</p>
        <button type="button" class="up-btn up-primary" onclick={retry}>Retry</button>
      </div>
    {:else if payload.status === "queued" || payload.status === "running"}
      <div class="up-state" role="status">
        <strong>{payload.status === "queued" ? "Preview queued" : "Preview running"}</strong>
        <p>{payload.reason || "The preview worker is preparing an artifact."}</p>
        {#if payload.jobId}
          <button type="button" class="up-btn up-danger" onclick={cancelJob} disabled={busyAction !== null}>
            {busyAction === "cancel" ? "Cancelling..." : "Cancel"}
          </button>
        {/if}
      </div>
    {:else if payload.status === "unavailable" || payload.kind === "unavailable"}
      <div class="up-state">
        <strong>Preview unavailable</strong>
        <p>{payload.reason || "No preview renderer is available for this file yet."}</p>
        <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null || loading}>
          {busyAction === "generate" ? "Generating..." : "Generate preview"}
        </button>
      </div>
    {:else if payload.kind === "image" || payload.kind === "cad" || payload.kind === "3d"}
      {#if primaryUrl}
        <div class="up-stage-toolbar">
          <button type="button" class="up-btn" onclick={() => { zoomed = !zoomed; }} aria-pressed={zoomed}>
            {zoomed ? "Fit to stage" : "Actual size"}
          </button>
          {#if dimensionsLabel}<span class="up-readout">{dimensionsLabel}</span>{/if}
        </div>
        <div class="up-media-wrap" class:up-zoomed={zoomed}>
          <img
            class="up-image"
            src={primaryUrl}
            alt={`${payload.kind === "image" ? "Preview" : "Safe thumbnail"} of ${payload.sourceName || fileNameOf(path)}`}
            onload={(event) => {
              const img = event.currentTarget as HTMLImageElement;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                naturalSize = { width: img.naturalWidth, height: img.naturalHeight };
              }
            }}
          />
        </div>
        {#if dimensionsLabel}<p class="up-note">Natural size: {dimensionsLabel}</p>{/if}
        {#if payload.kind === "cad" || payload.kind === "3d"}
          <p class="up-note">CAD and 3D files are shown as an exported safe thumbnail. Download the result for the full model.</p>
        {/if}
      {:else}
        <div class="up-state">
          <strong>No preview artifact yet</strong>
          <p>{payload.reason || "Generate a preview to create an authorized artifact."}</p>
          <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null}>
            Generate preview
          </button>
        </div>
      {/if}
    {:else if payload.kind === "svg"}
      {#if svgHref}
        <div class="up-stage-toolbar">
          <button type="button" class="up-btn" onclick={() => { showSvgSource = !showSvgSource; }} aria-expanded={showSvgSource}>
            {showSvgSource ? "Hide source" : "View source"}
          </button>
          <span class="up-readout">{sanitizedSvg.length.toLocaleString()} chars sanitized</span>
        </div>
        {#if showSvgSource}
          <pre class="up-code" aria-label="Sanitized SVG source">{sanitizedSvg}</pre>
        {:else}
          <div class="up-media-wrap">
            <img class="up-image" src={svgHref} alt={`SVG preview of ${payload.sourceName || fileNameOf(path)}`} />
          </div>
        {/if}
        <p class="up-note">Scripts, event handlers, embedded frames and unsafe URLs are removed before display.</p>
      {:else}
        <div class="up-state">
          <strong>Sanitized SVG unavailable</strong>
          <p>{payload.reason || "Generate a preview to produce a sanitized SVG."}</p>
          <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null}>
            Generate preview
          </button>
        </div>
      {/if}
    {:else if payload.kind === "pdf-pages" || payload.kind === "slides"}
      {#if pageArtifacts.length > 0 && currentPageUrl}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <div
          class="up-pages"
          tabindex="0"
          role="region"
          aria-label={`${payload.kind === "slides" ? "Slides" : "Pages"} viewer. Use left and right arrow keys to change page.`}
          onkeydown={onStageKeydown}
        >
          <div class="up-page-stage">
            <img
              class="up-image"
              src={currentPageUrl}
              alt={`${payload.kind === "slides" ? "Slide" : "Page"} ${safePageIndex + 1} of ${pageArtifacts.length}`}
            />
          </div>
          <div class="up-pager">
            <button type="button" class="up-btn" onclick={() => stepPage(-1)} disabled={safePageIndex <= 0}>
              Previous
            </button>
            <span class="up-readout">Page {safePageIndex + 1} of {pageArtifacts.length}</span>
            <button
              type="button"
              class="up-btn"
              onclick={() => stepPage(1)}
              disabled={safePageIndex >= pageArtifacts.length - 1}
            >
              Next
            </button>
          </div>
          <div class="up-thumbs" role="list" aria-label="Page thumbnails">
            {#each pageArtifacts as artifact, index (`${artifact.sha256}-${artifact.fileName}-${index}`)}
              {@const thumb = authorizedArtifactUrl(artifact)}
              <button
                type="button"
                class="up-thumb"
                class:up-thumb-active={index === safePageIndex}
                aria-current={index === safePageIndex ? "true" : undefined}
                aria-label={`Show page ${index + 1}`}
                onclick={() => { pageIndex = index; }}
              >
                {#if thumb}<img src={thumb} alt="" />{:else}<span>{index + 1}</span>{/if}
              </button>
            {/each}
          </div>
        </div>
      {:else}
        <div class="up-state">
          <strong>No page images available</strong>
          <p>{payload.reason || "Generate a preview to export page images."}</p>
          <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null}>
            Generate preview
          </button>
        </div>
      {/if}
    {:else if payload.kind === "table"}
      {#if payload.table && payload.table.columns.length > 0}
        <div class="up-table-toolbar">
          <span class="up-readout">Showing {pagedTable.slice.length} of {tableTotalRows} rows</span>
          {#if tableTruncated}<span class="up-badge up-warn">Truncated preview</span>{/if}
          <label class="up-page-size">
            <span>Rows per page</span>
            <select
              value={pageSize}
              onchange={(event) => {
                pageSize = Number((event.currentTarget as HTMLSelectElement).value) || 25;
                tablePage = 1;
              }}
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </label>
        </div>
        <div class="up-table-wrap">
          <table class="up-table">
            <thead>
              <tr>
                {#each tableColumns as column, index (index)}
                  <th scope="col">{column}</th>
                {/each}
              </tr>
            </thead>
            <tbody>
              {#each pagedTable.slice as row, rowIndex (`${pagedTable.page}-${rowIndex}`)}
                <tr>
                  {#each tableColumns as column, columnIndex (columnIndex)}
                    <td title={column}>{row[columnIndex] ?? ""}</td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="up-pager">
          <button
            type="button"
            class="up-btn"
            onclick={() => { tablePage = Math.max(1, pagedTable.page - 1); }}
            disabled={pagedTable.page <= 1}
          >
            Previous
          </button>
          <span class="up-readout">Page {pagedTable.page} of {pagedTable.totalPages}</span>
          <button
            type="button"
            class="up-btn"
            onclick={() => { tablePage = Math.min(pagedTable.totalPages, pagedTable.page + 1); }}
            disabled={pagedTable.page >= pagedTable.totalPages}
          >
            Next
          </button>
        </div>
      {:else}
        <div class="up-state">
          <strong>No table data available</strong>
          <p>{payload.reason || "Generate a preview to extract table rows."}</p>
          <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null}>
            Generate preview
          </button>
        </div>
      {/if}
    {:else if payload.kind === "audio" || payload.kind === "video"}
      {#if mediaUrl}
        <div class="up-media-wrap">
          {#if payload.kind === "audio"}
            <audio controls src={mediaUrl} aria-label={`Audio preview of ${payload.sourceName || fileNameOf(path)}`}></audio>
          {:else}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video
              controls
              src={mediaUrl}
              poster={posterUrl ?? undefined}
              aria-label={`Video preview of ${payload.sourceName || fileNameOf(path)}`}
            ></video>
          {/if}
        </div>
      {:else}
        <div class="up-state">
          <strong>No media stream available</strong>
          <p>{payload.reason || "Generate a preview to produce an authorized stream."}</p>
          <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null}>
            Generate preview
          </button>
        </div>
      {/if}
    {:else if payload.kind === "text"}
      {#if boundedText.length > 0}
        <pre class="up-code" aria-label="Text preview">{boundedText}</pre>
      {:else}
        <div class="up-state">
          <strong>No text preview available</strong>
          <p>{payload.reason || "Generate a preview to capture a bounded text excerpt."}</p>
          <button type="button" class="up-btn up-primary" onclick={generate} disabled={busyAction !== null}>
            Generate preview
          </button>
        </div>
      {/if}
    {:else}
      <div class="up-state">
        <strong>No renderer for this file type</strong>
        <p>{payload.reason || "Download the source or ask MSO Agent for a different output format."}</p>
        <button type="button" class="up-btn up-primary" onclick={retry}>Retry</button>
      </div>
    {/if}
  </div>

  {#if payload}
    <section class="up-section" aria-label="Revision history">
      <div class="up-section-head">
        <h3>Revision history</h3>
        {#if activeRevisionId}
          <button type="button" class="up-btn" onclick={previewSourceRevision}>Back to source preview</button>
        {/if}
      </div>
      {#if payload.revisions.length === 0}
        <p class="up-note">No ArtCraft revisions are recorded for this project yet.</p>
      {:else}
        <ul class="up-revision-list">
          {#each payload.revisions as revision, index (`${revision.revisionId}-${index}`)}
            <li>
              <button
                type="button"
                class="up-revision-item"
                class:up-revision-active={revision.revisionId === selectedRevisionId}
                aria-pressed={revision.revisionId === selectedRevisionId}
                onclick={() => { selectedRevisionId = revision.revisionId; }}
              >
                <span class="up-revision-id">{revision.revisionId.slice(0, 12)}</span>
                <span class="up-revision-summary">{revision.summary || revision.action}</span>
                <span class="up-readout">{revision.createdAt}</span>
              </button>
            </li>
          {/each}
        </ul>
        {#if selectedRevision}
          <div class="up-compare" aria-label={`Comparison for revision ${selectedRevision.revisionId}`}>
            <div class="up-compare-col">
              <h4>Current source</h4>
              <dl>
                <dt>Path</dt><dd><code>{payload.sourcePath}</code></dd>
                <dt>SHA-256</dt><dd><code>{payload.sourceSha256 || "Unavailable"}</code></dd>
                <dt>Size</dt><dd>{formatBytes(payload.sourceSizeBytes)}</dd>
                <dt>Engine</dt><dd>{payload.engine === "pure-code" ? "Pure code" : (payload.appId ?? "ArtCraft")}</dd>
              </dl>
            </div>
            <div class="up-compare-col">
              <h4>Revision {selectedRevision.revisionId.slice(0, 12)}</h4>
              <dl>
                <dt>Output</dt><dd><code>{selectedRevision.outputPath}</code></dd>
                <dt>SHA-256</dt><dd><code>{selectedRevision.outputSha256 || "Unavailable"}</code></dd>
                <dt>Size</dt><dd>{formatBytes(selectedRevision.sizeBytes)}</dd>
                <dt>Engine</dt>
                <dd>
                  {selectedRevision.engine === "pure-code" ? "Pure code" : (selectedRevision.appId ?? "ArtCraft")}
                  {selectedRevision.toolVersion}
                </dd>
                <dt>Action</dt><dd>{selectedRevision.action}</dd>
                <dt>Created</dt><dd>{selectedRevision.createdAt}</dd>
                <dt>Job</dt><dd><code>{selectedRevision.jobId}</code></dd>
                <dt>Summary</dt><dd>{selectedRevision.summary || "No summary recorded."}</dd>
              </dl>
              {#if selectedRevision.revisionId !== activeRevisionId}
                <button type="button" class="up-btn up-primary" onclick={previewSelectedRevision}>
                  Preview this revision
                </button>
              {/if}
            </div>
          </div>
        {/if}
      {/if}

      <form
        class="up-revise"
        onsubmit={(event) => {
          event.preventDefault();
          void requestAgentRevision();
        }}
      >
        <div class="up-revise-row">
          <label class="up-revise-label">
            <span>Ask MSO Agent to revise</span>
            <input
              type="text"
              bind:value={revisionInstruction}
              placeholder="Describe the change you want"
              autocomplete="off"
            />
          </label>
          <button type="submit" class="up-btn up-primary">Ask MSO Agent to revise</button>
        </div>
      </form>
      {#if revisionFeedback}<p class="up-note" role="status">{revisionFeedback}</p>{/if}
      {#if !onRequestAgentRevision && lastPrompt}
        <label class="up-prompt-label">
          <span>Structured revision prompt</span>
          <textarea class="up-code up-prompt" readonly rows="5" value={lastPrompt}></textarea>
        </label>
      {/if}
    </section>
  {/if}
</section>

<style>
  .up-root {
    container-type: inline-size;
    display: grid;
    gap: 0.75rem;
    min-width: 0;
    color: var(--text);
    font-size: 0.875rem;
    line-height: 1.45;
  }
  .up-root *, .up-root *::before, .up-root *::after { box-sizing: border-box; }
  .up-header, .up-section, .up-stage {
    min-width: 0;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--panel);
    padding: 0.75rem;
  }
  .up-stage { background: var(--card); display: grid; gap: 0.625rem; }
  .up-header { display: grid; gap: 0.5rem; }
  .up-header-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .up-badges, .up-actions, .up-stage-toolbar, .up-pager, .up-table-toolbar {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
    min-width: 0;
  }
  .up-badge {
    display: inline-flex;
    align-items: center;
    min-height: 1.75rem;
    padding: 0.125rem 0.5rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font-size: 0.75rem;
    font-weight: 600;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .up-badge.up-ok { background: var(--ok-bg); color: var(--ok); border-color: var(--ok); }
  .up-badge.up-warn { background: var(--warn-bg); color: var(--warn); border-color: var(--warn); }
  .up-badge.up-danger { background: var(--danger-bg); color: var(--danger); border-color: var(--danger); }
  .up-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    min-height: var(--ui-control-height, 44px);
    padding: 0.375rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
    min-width: 0;
    white-space: normal;
    text-align: center;
  }
  .up-btn:hover:not(:disabled) { border-color: var(--accent); }
  .up-btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .up-btn.up-primary { background: var(--accent); border-color: var(--accent); color: var(--accent-text); }
  .up-btn.up-danger { background: var(--danger-bg); border-color: var(--danger); color: var(--danger); }
  .up-btn:focus-visible, .up-revision-item:focus-visible, .up-thumb:focus-visible,
  .up-root input:focus-visible, .up-root select:focus-visible, .up-root textarea:focus-visible,
  .up-pages:focus-visible, .up-code:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .up-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    color: var(--muted);
    font-size: 0.75rem;
    min-width: 0;
  }
  .up-meta code, .up-compare code { font-family: var(--font-mono); overflow-wrap: anywhere; color: var(--text); }
  .up-progress-wrap { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
  .up-progress {
    flex: 1 1 8rem;
    height: 0.5rem;
    border-radius: 999px;
    background: var(--surface);
    border: 1px solid var(--border);
    overflow: hidden;
    min-width: 0;
  }
  .up-progress-fill { height: 100%; background: var(--accent); transition: width 160ms ease; }
  .up-progress-text, .up-readout {
    font-family: var(--font-mono);
    font-size: 0.75rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .up-state {
    display: grid;
    gap: 0.5rem;
    justify-items: center;
    text-align: center;
    padding: 1.5rem 1rem;
    min-width: 0;
  }
  .up-state p { margin: 0; color: var(--muted); max-width: 36rem; overflow-wrap: anywhere; }
  .up-state.up-error-state {
    background: var(--danger-bg);
    border: 1px solid var(--danger);
    border-radius: var(--feature-panel-radius);
  }
  .up-state.up-error-state strong { color: var(--danger); }
  .up-media-wrap {
    min-width: 0;
    overflow: auto;
    display: grid;
    justify-items: center;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    padding: 0.5rem;
  }
  .up-image {
    max-width: 100%;
    max-height: 32rem;
    width: auto;
    height: auto;
    object-fit: contain;
    transition: transform 160ms ease;
  }
  .up-zoomed .up-image { max-width: none; max-height: none; transform: scale(1.35); transform-origin: center; }
  .up-note { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .up-code {
    margin: 0;
    min-width: 0;
    max-height: 22rem;
    overflow: auto;
    padding: 0.625rem;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 0.75rem;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .up-pages { display: grid; gap: 0.5rem; min-width: 0; border-radius: var(--feature-panel-radius); }
  .up-page-stage {
    display: grid;
    place-items: center;
    min-width: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    padding: 0.5rem;
    overflow: auto;
  }
  .up-pages .up-image { max-height: 28rem; }
  .up-thumbs { display: flex; gap: 0.5rem; overflow-x: auto; padding: 0.125rem; min-width: 0; }
  .up-thumb {
    flex: 0 0 auto;
    width: 4.5rem;
    height: 3.5rem;
    padding: 0.125rem;
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    background: var(--surface);
    color: var(--text);
    min-height: var(--ui-control-height, 44px);
    cursor: pointer;
    display: grid;
    place-items: center;
    font-family: var(--font-mono);
    font-size: 0.75rem;
    overflow: hidden;
  }
  .up-thumb img { max-width: 100%; max-height: 100%; object-fit: contain; }
  .up-thumb.up-thumb-active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .up-table-wrap {
    max-width: 100%;
    min-width: 0;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
  }
  .up-table { width: 100%; border-collapse: collapse; font-size: 0.8125rem; }
  .up-table th, .up-table td {
    padding: 0.5rem 0.625rem;
    border-bottom: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
    white-space: nowrap;
    overflow-wrap: anywhere;
  }
  .up-table th { position: sticky; top: 0; background: var(--panel); color: var(--muted); font-weight: 600; }
  .up-table tr:last-child td { border-bottom: 0; }
  .up-page-size { display: inline-flex; align-items: center; gap: 0.375rem; font-size: 0.75rem; color: var(--muted); }
  .up-root input[type="text"], .up-root select, .up-root textarea {
    min-height: var(--ui-control-height, 44px);
    padding: 0.375rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    min-width: 0;
  }
  .up-root input[type="text"] { flex: 1 1 12rem; width: 100%; }
  .up-media-wrap audio, .up-media-wrap video { width: 100%; max-width: 100%; min-width: 0; }
  .up-media-wrap video { max-height: 28rem; border-radius: var(--feature-panel-radius); background: var(--surface); }
  .up-section { display: grid; gap: 0.625rem; }
  .up-section h3, .up-section h4 { margin: 0; font-size: 0.875rem; }
  .up-section h4 { font-size: 0.8125rem; color: var(--muted); }
  .up-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .up-revision-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.375rem; min-width: 0; }
  .up-revision-item {
    width: 100%;
    min-width: 0;
    min-height: var(--ui-control-height, 44px);
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
    padding: 0.375rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .up-revision-item.up-revision-active { border-color: var(--accent); }
  .up-revision-id { font-family: var(--font-mono); font-size: 0.75rem; color: var(--text); }
  .up-revision-summary { flex: 1 1 8rem; min-width: 0; overflow-wrap: anywhere; font-size: 0.8125rem; }
  .up-compare {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: 0.75rem;
    min-width: 0;
  }
  .up-compare-col {
    min-width: 0;
    padding: 0.625rem;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
    display: grid;
    gap: 0.5rem;
    align-content: start;
  }
  .up-compare dl {
    margin: 0;
    display: grid;
    grid-template-columns: minmax(4rem, auto) minmax(0, 1fr);
    gap: 0.25rem 0.5rem;
    font-size: 0.75rem;
  }
  .up-compare dt { color: var(--muted); }
  .up-compare dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .up-revise { display: grid; gap: 0.375rem; min-width: 0; }
  .up-revise-label, .up-prompt-label { display: grid; gap: 0.25rem; font-size: 0.75rem; font-weight: 600; color: var(--muted); }
  .up-revise-label { flex: 1 1 14rem; min-width: 0; }
  .up-revise-label input { font-weight: 400; }
  .up-revise-row { display: flex; align-items: end; gap: 0.5rem; flex-wrap: wrap; min-width: 0; }
  .up-prompt { width: 100%; resize: vertical; font-weight: 400; }
  .up-feedback { margin: 0; padding: 0.5rem 0.75rem; border-radius: var(--feature-panel-radius); overflow-wrap: anywhere; }
  .up-danger-feedback { background: var(--danger-bg); color: var(--danger); border: 1px solid var(--danger); }
  @container (max-width: 34rem) {
    .up-header-row { flex-direction: column; align-items: stretch; }
    .up-actions { width: 100%; }
    .up-actions .up-btn { flex: 1 1 8rem; }
    .up-compare { grid-template-columns: minmax(0, 1fr); }
    .up-revise-row .up-btn { width: 100%; }
    .up-table th, .up-table td { padding: 0.375rem 0.5rem; }
  }
</style>
