<script lang="ts">
  import type { UploadProgressState } from "./files-extended-api.ts";
  import type { UploadItem } from "./files-meta.ts";

  let {
    uid,
    uploading,
    uploadCount,
    progress,
    clash,
    onPickFiles,
    onResolveClash,
  }: {
    uid: string;
    uploading: boolean;
    uploadCount: number;
    progress: UploadProgressState | null;
    clash: string[] | null;
    onPickFiles: (items: UploadItem[]) => void;
    onResolveClash: (choice: "replace" | "skip" | "cancel") => void;
  } = $props();

  let inputEl = $state<HTMLInputElement | undefined>(undefined);

  let uploadTarget = $state<string | null>(null);
  let hintAtTop = $state(false);

  export function previewTarget(path: string | null, over?: DragEvent) {
    uploadTarget = path;
    if (path && over?.currentTarget instanceof HTMLElement) {
      // Float opposite the pointer so a target near the last row stays visible.
      const box = over.currentTarget.getBoundingClientRect();
      hintAtTop = over.clientY > box.top + box.height / 2;
    }
  }

  export function openPicker() {
    inputEl?.click();
  }

  function handleInputChange(event: Event) {
    const target = event.currentTarget as HTMLInputElement;
    const files = Array.from(target.files ?? []);
    if (files.length > 0) {
      const items: UploadItem[] = files.map((file) => {
        const withRel = file as File & { webkitRelativePath?: string };
        return { relPath: withRel.webkitRelativePath || file.name, file };
      });
      onPickFiles(items);
    }
    target.value = "";
  }
</script>

<input
  id={`${uid}-upload-input`}
  class="sr-only"
  type="file"
  multiple
  aria-label="Choose files to upload"
  bind:this={inputEl}
  onchange={handleInputChange}
/>

{#if uploadTarget}
  <div class={["drop-banner", { "hint-at-top": hintAtTop }]} role="status" aria-live="polite">
    <strong>Drop files or folders to upload</strong>
    <code>{uploadTarget}</code>
  </div>
{/if}

{#if clash}
  <div class="feedback error" role="alertdialog" aria-label="Files already exist" data-upload-clash>
    <p>Already in this folder: {clash.slice(0, 5).join(", ")}{clash.length > 5 ? ` and ${clash.length - 5} more` : ""}. Uploading replaces files with the same name.</p>
    <button type="button" onclick={() => onResolveClash("skip")}>Skip existing</button>
    <button type="button" onclick={() => onResolveClash("replace")}>Replace</button>
    <button type="button" onclick={() => onResolveClash("cancel")}>Cancel</button>
  </div>
{/if}

{#if uploading}
  <div class="upload-progress-bar" role="status" aria-live="polite" data-upload-progress>
    <div class="upload-meta">
      <span>Uploading {uploadCount} {uploadCount === 1 ? "file" : "files"}...</span>
      <span>{progress ? `${progress.pct}%` : "Starting..."}</span>
    </div>
    <div class="usage-track">
      <div class="usage-fill" style={`width: ${progress ? progress.pct : 8}%`}></div>
    </div>
  </div>
{/if}
