<script lang="ts">
  import {
    ApiError,
    ICON_ACCEPT,
    ICON_PRESHRINK_MAX_EDGE,
    ICON_TRANSPORT_LIMIT_BYTES,
    iconFileProblem,
    readAccountAvatar,
    removeAccountIcon,
    uploadAccountIcon,
    type AccountImageProfile,
  } from "./settings-account-api.ts";

  import { onMount } from "svelte";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let isOwner = $derived(role === "owner");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let preview = $state<string | null>(null);
  let pendingRemove = $state(false);
  let fileInput = $state<HTMLInputElement | null>(null);

  let shown = $derived(preview);

  function formatError(err: unknown, fallback: string): string {
    return err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback;
  }

  /** Downscale + re-encode so the upload clears the 1 MiB proxy body limit. The
   *  server re-decodes and re-encodes what it stores, so these bytes are never
   *  trusted, only transported. */
  async function preshrink(file: File): Promise<Blob> {
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const scale = Math.min(1, ICON_PRESHRINK_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) { bitmap.close(); return file; }
      context.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      for (const quality of [0.9, 0.75, 0.6]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));
        if (blob && blob.size > 0 && blob.size < file.size) return blob;
      }
      return file;
    } catch {
      return file;
    }
  }

  async function handleFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file || !isOwner || busy) return;
    error = null;
    notice = null;
    const problem = iconFileProblem(file);
    if (problem) { error = problem; return; }
    busy = true;
    try {
      const shrunk = await preshrink(file);
      if (shrunk.size > ICON_TRANSPORT_LIMIT_BYTES) {
        throw new ApiError("That image is still too large after shrinking. Pick a smaller one.", 413);
      }
      const profile: AccountImageProfile = await uploadAccountIcon(shrunk, new AbortController().signal);
      preview = profile.icon.src;
      notice = "Account avatar updated.";
    } catch (err) {
      error = formatError(err, "Could not upload the avatar.");
    } finally {
      busy = false;
    }
  }

  async function handleRemove() {
    if (!isOwner || busy) return;
    busy = true;
    error = null;
    notice = null;
    try {
      await removeAccountIcon(new AbortController().signal);
      preview = null;
      pendingRemove = false;
      notice = "Custom avatar removed. The default icon is active again.";
    } catch (err) {
      error = formatError(err, "Could not remove the avatar.");
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    if (!isOwner) return;
    const ctrl = new AbortController();
    void readAccountAvatar(ctrl.signal).then(
      (src) => { if (!ctrl.signal.aborted) preview = src; },
      () => undefined,
    );
    return () => ctrl.abort();
  });
</script>

<div class="settings-card" data-avatar-state={busy ? "saving" : "ready"}>
  <h3 class="card-heading">Account Avatar</h3>
  {#if !isOwner}
    <p class="feedback pending">Owner role is required to change the account avatar.</p>
  {:else}
    <div class="avatar-row">
      <span class="avatar-frame" aria-hidden="true">
        {#if shown}
          <img src={shown} alt="" width="64" height="64" />
        {:else}
          <svg viewBox="0 0 24 24" class="avatar-glyph"><use href="#g-people" /></svg>
        {/if}
      </span>
      <div class="avatar-copy">
        <p class="status-msg">
          A square PNG, JPEG, WebP, GIF, or AVIF under 1 MiB works best. Images are resized to 1024 px and re-encoded on the host.
        </p>
        <div class="action-row">
          <label class="upload-btn" class:disabled={busy}>
            <input
              bind:this={fileInput}
              type="file"
              accept={ICON_ACCEPT}
              disabled={busy}
              onchange={handleFile}
            />
            {busy ? "Uploading..." : "Upload image"}
          </label>
          {#if shown}
            {#if pendingRemove}
              <button type="button" class="danger" disabled={busy} onclick={() => void handleRemove()}>
                {busy ? "Removing..." : "Confirm remove"}
              </button>
              <button type="button" disabled={busy} onclick={() => { pendingRemove = false; }}>Cancel</button>
            {:else}
              <button type="button" disabled={busy} onclick={() => { pendingRemove = true; }}>Remove avatar</button>
            {/if}
          {/if}
        </div>
      </div>
    </div>
    {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {/if}
</div>

<style>
  .settings-card {
    display: grid;
    gap: 0.75rem;
    padding: 0.875rem 1rem;
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    min-width: 0;
  }
  .card-heading { margin: 0; font-size: 0.875rem; font-weight: 600; color: var(--text); }
  .status-msg { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .avatar-row { display: flex; align-items: flex-start; gap: 0.875rem; flex-wrap: wrap; min-width: 0; }
  .avatar-frame {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    flex-shrink: 0;
    overflow: hidden;
    border-radius: 50%;
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .avatar-frame img { width: 100%; height: 100%; object-fit: cover; }
  .avatar-glyph { width: 32px; height: 32px; fill: none; stroke: var(--muted); stroke-width: 2; }
  .avatar-copy { display: grid; gap: 0.5rem; min-width: 0; flex: 1 1 14rem; }
  .action-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .upload-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    min-height: 2.25rem;
    padding: 0.35rem 0.75rem;
    font-size: 0.8125rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    cursor: pointer;
    overflow: hidden;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }
  .upload-btn input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .upload-btn.disabled { opacity: 0.55; cursor: not-allowed; }
  button {
    min-height: 2.25rem;
    padding: 0.35rem 0.75rem;
    font: inherit;
    font-size: 0.8125rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }
  button.danger { color: var(--danger); border-color: var(--danger); }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .feedback { margin: 0; font-size: 0.8125rem; }
  .feedback.ok { color: var(--ok); }
  .feedback.error { color: var(--danger); }
  .feedback.pending { color: var(--muted); }
  @media (pointer: coarse) {
    button, .upload-btn { min-height: 2.75rem; }
  }
</style>
