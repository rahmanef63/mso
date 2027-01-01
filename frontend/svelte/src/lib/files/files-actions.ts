import { tick } from "svelte";
import type { FsEntryMeta } from "./files-api.ts";
import type { FilesState } from "./files-controller.ts";
import type { createFilesController } from "./files-controller.ts";

type FilesController = ReturnType<typeof createFilesController>;
import { fetchFsUsage } from "./files-extended-api.ts";
import { joinFsPath } from "./files-path-utils.ts";
import { decodeFileText, encodeFileText } from "./files-text-format.ts";
import { createUploadActions } from "./files-upload-actions.ts";
import { createSelectActions } from "./files-select-actions.ts";

export { isDraftDirty } from "./files-select-actions.ts";
export type { FilesActionsDeps } from "./files-actions-types.ts";
import type { FilesActionsDeps } from "./files-actions-types.ts";

export function createFilesActions(deps: FilesActionsDeps) {
  const select = createSelectActions(deps);
  const { closePreview, draftHeld } = select;

  const upload = createUploadActions(deps, loadUsage);
  let usageAbort: AbortController | undefined;

  function toggleQuickLook(): void {
    const view = deps.view;
    if (view.kind !== "ready") return;
    if (view.preview.kind !== "idle") { closePreview(); return; }
    const pick = deps.filteredEntries.find(
      (e) => e.kind === "file" && (e.name === deps.selectedName || deps.selectedNames.has(e.name)),
    ) ?? deps.filteredEntries.find((e) => e.kind === "file");
    if (pick) select.openFile(pick);
    else deps.controller?.setNotice("No files to preview in this folder.");
  }

  async function loadUsage(targetPath?: string): Promise<void> {
    usageAbort?.abort();
    const ctrl = (usageAbort = new AbortController());
    deps.usageLoading = true;
    try {
      const info = await fetchFsUsage(targetPath, ctrl.signal);
      if (!ctrl.signal.aborted) deps.diskUsage = info;
    } catch {
      // keep the previous or idle usage value
    } finally {
      if (!ctrl.signal.aborted) deps.usageLoading = false;
    }
  }

  async function copyPathText(targetPath: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(targetPath);
      deps.controller?.setNotice(`Copied path "${targetPath}".`);
    } catch {
      deps.controller?.setNotice(`Path: ${targetPath}`);
    }
  }

  async function toggleNewFolder(): Promise<void> {
    if (deps.creatingFolder) {
      deps.creatingFolder = false;
      deps.newFolderName = "";
      return;
    }
    deps.controller?.clearFeedback();
    deps.creatingFolder = true;
    deps.newFolderName = "";
    await tick();
    deps.newFolderInput?.focus();
  }

  async function submitNewFolder(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (await deps.controller?.mkdir(deps.newFolderName)) {
      deps.creatingFolder = false;
      deps.newFolderName = "";
    } else {
      await tick();
      deps.newFolderInput?.focus();
    }
  }

  function startRename(name: string): void {
    if (draftHeld()) return;
    deps.controller?.clearFeedback();
    deps.renamingName = name;
    deps.renameDraft = name;
    deps.confirmDeleteName = null;
  }

  async function submitRename(fromName: string): Promise<void> {
    if (draftHeld()) return;
    const view = deps.view;
    const toName = deps.renameDraft.trim();
    if (await deps.controller?.renameEntry(fromName, deps.renameDraft)) {
      deps.renamingName = null;
      if (view.kind === "ready" && toName && fromName !== toName) {
        deps.onUndoEntry?.({
          kind: "rename",
          dir: view.path,
          pairs: [{ from: fromName, to: toName }],
          label: `Rename "${fromName}"`,
        });
      }
    }
  }

  async function startEdit(path: string, content: string): Promise<void> {
    const { text, readOnly } = decodeFileText(content);
    if (readOnly) { deps.controller?.setNotice(readOnly); return; }
    deps.controller?.clearFeedback();
    deps.editing = true;
    deps.editPath = path;
    deps.draft = text;
    await tick();
    deps.editorEl?.focus();
  }

  async function saveEdit(path: string): Promise<void> {
    const view = deps.view;
    if (view.kind !== "ready" || view.preview.kind !== "ready" || view.preview.path !== path) return;
    const loaded = view.preview.content;
    const content = encodeFileText(deps.draft, decodeFileText(loaded).eol);
    if (await deps.controller?.saveFile(path, content, loaded)) {
      deps.editing = false;
      deps.editPath = null;
    }
  }

  function containsDraft(names: Iterable<string>): boolean {
    const view = deps.view, path = deps.editPath;
    if (view.kind !== "ready" || !path) return false;
    for (const name of names) {
      const target = joinFsPath(view.path, name);
      if (path === target || path.startsWith(target + "/")) return draftHeld();
    }
    return false;
  }

  function startDelete(name: string): void {
    if (containsDraft([name])) return;
    deps.controller?.clearFeedback();
    deps.confirmDeleteName = name;
    deps.renamingName = null;
  }

  async function confirmDelete(name: string): Promise<void> {
    if (!containsDraft([name]) && await deps.controller?.removeEntry(name)) {
      const next = new Set(deps.selectedNames);
      next.delete(name);
      deps.selectedNames = next;
    }
    deps.confirmDeleteName = null;
  }

  async function handleBatchDelete(): Promise<void> {
    if (containsDraft(deps.selectedNames)) return;
    if (await deps.controller?.batchDelete([...deps.selectedNames])) deps.selectedNames = new Set();
  }

  async function handleBatchTransfer(mode: "copy" | "move", dest: string): Promise<void> {
    const view = deps.view;
    const names = [...deps.selectedNames];
    if (mode === "move" && containsDraft(names)) return;
    await deps.controller?.batchTransfer(mode, names, dest, (done) => {
      if (mode !== "move" || view.kind !== "ready") return;
      deps.onUndoEntry?.({
        kind: "move",
        pairs: done.map((n) => ({ from: joinFsPath(view.path, n), to: joinFsPath(dest.trim(), n) })),
        label: `Move ${done.length} item(s)`,
      });
      deps.selectedNames = new Set([...deps.selectedNames].filter((n) => !done.includes(n)));
    });
  }

  return {
    ...select, toggleQuickLook, loadUsage, ...upload,
    copyPathText, toggleNewFolder,
    submitNewFolder, startRename, submitRename, startEdit, saveEdit, startDelete,
    confirmDelete, handleBatchDelete, handleBatchTransfer,
  };
}
