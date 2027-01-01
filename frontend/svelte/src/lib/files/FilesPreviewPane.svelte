<script lang="ts">
  import { tick, type Component } from "svelte";
  import { decodeFileText } from "./files-text-format.ts";
  import { touchGlyphs } from "./files-touch-glyphs.ts";
  import { mediaKindFor } from "./files-meta.ts";
  import { canOpenInMediaViewer } from "./files-entry-meta.ts";
  import { buildRawFileUrl } from "./files-extended-api.ts";
  import type { FilePreviewState } from "./files-controller.ts";
  import { shouldAutoUniversalPreview } from "../media/universal-preview-formats.ts";
  import FilesQuickLook from "./FilesQuickLook.svelte";

  type UniversalPreviewComp = Component<{
    path: string;
    projectId?: string;
    tenantId?: string;
    rawSourceUrl?: string;
  }>;

  let {
    uid,
    finder = false, iosReader = false,
    preview,
    busy,
    editing,
    editPath,
    draft = $bindable(""),
    editorEl = $bindable(undefined),
    onCopyPath,
    onClose,
    onStartEdit,
    onSaveEdit,
    onCancelEdit,
    onOpenViewer,
  }: {
    uid: string;
    finder?: boolean; iosReader?: boolean;
    preview: Exclude<FilePreviewState, { kind: "idle" }>;
    busy: boolean;
    editing: boolean;
    editPath: string | null;
    draft: string;
    editorEl: HTMLTextAreaElement | undefined;
    onCopyPath: (path: string) => void;
    onClose: () => void;
    onStartEdit: (path: string, content: string) => void;
    onSaveEdit: (path: string) => void;
    onCancelEdit: () => void;
    onOpenViewer?: (path: string) => void;
  } = $props();

  let universalOverride = $state<{ path: string; enabled: boolean } | null>(null);
  let UniversalViewer = $state<UniversalPreviewComp | null>(null);
  let viewerLoadError = $state<string | null>(null);

  let editButton = $state<HTMLButtonElement>();
  let loadedText = $derived(editing && preview.kind === "ready" ? decodeFileText(preview.content).text : "");

  async function cancelEdit(event: MouseEvent) {
    onCancelEdit();
    if (event.detail !== 0) return;
    await tick();
    editButton?.focus({ preventScroll: true });
  }

  let canEdit = $derived(
    preview.kind === "ready" && ["text", "code", "markdown"].includes(preview.mediaKind ?? mediaKindFor(preview.name)),
  );
  let canOpenViewer = $derived(
    preview.kind === "ready" && Boolean(onOpenViewer)
      && canOpenInMediaViewer(preview.mediaKind ?? mediaKindFor(preview.name), preview.name),
  );
  let useUniversal = $derived.by(() => {
    if (preview.kind !== "ready" || (editing && editPath === preview.path)) return false;
    if (universalOverride && universalOverride.path === preview.path) return universalOverride.enabled;
    return shouldAutoUniversalPreview(preview.path);
  });
  let rawSourceUrl = $derived.by(() => {
    try { return buildRawFileUrl(preview.path); } catch { return undefined; }
  });

  $effect(() => {
    if (!useUniversal || UniversalViewer) return;
    let active = true;
    viewerLoadError = null;
    void import("../media/UniversalPreview.svelte")
      .then((mod) => { if (active) UniversalViewer = mod.default; })
      .catch(() => { if (active) viewerLoadError = "Could not load Universal Preview component."; });
    return () => { active = false; };
  });

  function toggleUniversal() {
    if (preview.kind !== "ready") return;
    universalOverride = { path: preview.path, enabled: !useUniversal };
  }
</script>

{#snippet universalBody()}
  {#if preview.kind === "ready"}
    {#if viewerLoadError}
      <p class="feedback error" role="alert">{viewerLoadError}</p>
    {:else if UniversalViewer}
      <UniversalViewer path={preview.path} {rawSourceUrl} />
    {:else}
      <p class="files-status" role="status" aria-live="polite">Loading Universal Preview...</p>
    {/if}
  {/if}
{/snippet}

{#snippet openViewer()}
    {#if canOpenViewer && preview.kind === "ready"}
      <button type="button" class="compact-btn" aria-label="Open in Media Viewer" title="Open in Media Viewer"
        disabled={busy} onclick={() => onOpenViewer?.(preview.path)}>{finder ? "Open" : "Open in Media Viewer"}</button>
    {/if}
{/snippet}

<FilesQuickLook {uid} {finder} {iosReader} {preview} {busy} {editing} {editPath} bind:draft bind:editorEl {onCopyPath} onClose={onClose} customBody={useUniversal ? universalBody : undefined}>
  {#snippet viewAction()}
    {#if iosReader}{@render openViewer()}{/if}
    {#if preview.kind === "ready" && !(editing && editPath === preview.path)}
      <button type="button" class={["compact-btn", { active: useUniversal }]} disabled={busy} onclick={toggleUniversal}>
        {useUniversal ? "Standard view" : "Universal Preview"}
      </button>
    {/if}
  {/snippet}
  {#snippet headerActions()}
    {#if !iosReader}{@render openViewer()}{/if}
    {#if canEdit && preview.kind === "ready" && !(editing && editPath === preview.path)}
      <button type="button" class="compact-btn" bind:this={editButton} aria-label="Edit" title="Edit"
        disabled={busy} onclick={() => onStartEdit(preview.path, preview.content)}>
        {#if iosReader}
          <svg class="reader-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={touchGlyphs.rename} /></svg>
        {/if}
        <span>Edit</span>
      </button>
    {/if}
  {/snippet}
  {#snippet editorFooter()}
    {#if preview.kind === "ready"}
      <div class="editor-actions">
        <button type="button" class="primary" disabled={busy} onclick={() => onSaveEdit(preview.path)}>{busy ? "Saving..." : "Save"}</button>
        <button type="button" disabled={busy} onclick={cancelEdit}>Cancel</button>
        {#if draft !== loadedText}<span class="dirty-notice" role="status">Unsaved changes</span>{/if}
      </div>
    {/if}
  {/snippet}
</FilesQuickLook>
