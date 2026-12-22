import type { FilesActionsDeps } from "./files-actions-types.ts";
import type { UploadProgressState } from "./files-extended-api.ts";
import { readDropEntries, type UploadItem } from "./files-meta.ts";

export function createUploadActions(deps: FilesActionsDeps, loadUsage: (path?: string) => Promise<void>) {
  const topName = (item: UploadItem) => item.relPath.split("/").find(Boolean) ?? item.relPath;

  async function handleUpload(items: UploadItem[]): Promise<void> {
    const view = deps.view;
    if (!items.length || view.kind !== "ready") return;
    if (deps.uploading || view.busy) {
      deps.controller?.setNotice("Not uploaded: another change is still running. Try again when it finishes.");
      return;
    }
    // The host replaces files of the same name, so ask before that happens.
    const present = new Set(view.entries.map((entry) => entry.name));
    const names = [...new Set(items.map(topName))].filter((name) => present.has(name));
    if (names.length) { deps.uploadClash = { items, names }; return; }
    await startUpload(items);
  }

  async function resolveUploadClash(choice: "replace" | "skip" | "cancel"): Promise<void> {
    const clash = deps.uploadClash;
    deps.uploadClash = null;
    if (!clash || choice === "cancel") return;
    const items = choice === "replace" ? clash.items : clash.items.filter((item) => !clash.names.includes(topName(item)));
    if (items.length) await startUpload(items);
  }

  async function startUpload(items: UploadItem[]): Promise<void> {
    deps.uploading = true;
    deps.uploadCount = items.length;
    deps.uploadProgress = { loaded: 0, total: 0, pct: 0 };
    try {
      const res = await deps.controller?.uploadFiles(items, (p: UploadProgressState) => { deps.uploadProgress = p; });
      const view = deps.view;
      if (res && view.kind === "ready" && view.roots.length > 0) void loadUsage(view.path);
    } finally {
      deps.uploading = false;
      deps.uploadProgress = null;
    }
  }

  function handleDragOver(event: DragEvent): void {
    if (event.dataTransfer?.types.includes("Files")) {
      event.preventDefault();
      deps.dragActive = true;
    }
  }

  function handleDragLeave(event: DragEvent): void {
    if (event.currentTarget === event.target) deps.dragActive = false;
  }

  function handleDrop(event: DragEvent): void {
    event.preventDefault();
    deps.dragActive = false;
    if (event.dataTransfer) {
      void readDropEntries(event.dataTransfer).then((items) => {
        if (items.length) void handleUpload(items);
      });
    }
  }

  return { handleUpload, resolveUploadClash, handleDragOver, handleDragLeave, handleDrop };
}
