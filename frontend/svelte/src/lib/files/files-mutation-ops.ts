import { ApiError, createDirectory, deleteFsEntry, writeTextFile, type ShellBridge } from "./files-api.ts";
import { batchDeleteFsEntries, batchTransferFsEntries, renameFsEntry } from "./files-extended-api.ts";
import { joinFsPath, validateEntryName, validateListedName } from "./files-path-utils.ts";
import { checkDisk } from "./files-disk-check.ts";
import { refusal, withoutReplacing } from "./files-no-replace.ts";
import { mediaKindFor } from "./files-meta.ts";
import type { FilePreviewState, FilesReadyState } from "./files-controller-types.ts";

export type MutationContext = {
  readonly currentReady: FilesReadyState | null;
  readonly disposed: () => boolean;
  readonly emitReady: (patch: Partial<FilesReadyState>) => void;
  readonly fetcher: typeof fetch;
  readonly bridge?: ShellBridge;
  readonly runMutation: (
    work: (signal: AbortSignal, dirPath: string) => Promise<MutationOutcome>,
    fallbackError: string,
  ) => Promise<boolean>;
};

export type MutationOutcome = {
  notice: string;
  actionError?: string | null;
  updatePreview?: (preview: FilePreviewState) => FilePreviewState | undefined;
};

function previewIsWithin(preview: FilePreviewState, path: string): boolean {
  return preview.kind !== "idle" && (preview.path === path || preview.path.startsWith(`${path}/`));
}

export function createMutationOps(ctx: MutationContext) {
  const runMutation = ctx.runMutation;
  const fetcher = ctx.fetcher;
  const options = { bridge: ctx.bridge };

/** `loaded` is the text the edit started from; when given, a file that changed since is left alone. */
async function saveFile(path: string, content: string, loaded?: string): Promise<boolean> {
  return runMutation(async (signal) => {
    if (loaded !== undefined && await checkDisk(path, loaded, signal, fetcher, options.bridge) === "changed") {
      throw new ApiError("Not saved: this file changed on disk after you opened it. Copy your edit, cancel, and open the file again.", 409);
    }
    await writeTextFile(path, content, signal, fetcher, options.bridge);
    return {
      notice: "File saved.",
      updatePreview: (preview) => {
        if (preview.kind === "idle" || preview.path !== path) return;
        if (preview.kind === "ready") return { ...preview, content };
        return { kind: "ready", path, name: preview.name, content, mediaKind: mediaKindFor(preview.name) };
      },
    };
  }, "Could not save file. Check the backend and retry.");
}

async function mkdir(name: string): Promise<boolean> {
  if (ctx.disposed() || !ctx.currentReady || ctx.currentReady.busy) return false;
  const invalid = validateEntryName(name, "Folder");
  if (invalid) { ctx.emitReady({ busy: false, notice: null, actionError: invalid }); return false; }
  const trimmed = name.trim();
  if (ctx.currentReady.entries.some((entry) => entry.name === trimmed)) {
    ctx.emitReady({ busy: false, notice: null, actionError: "A file or folder with this name already exists." });
    return false;
  }
  return runMutation(async (signal, dirPath) => {
    await createDirectory(joinFsPath(dirPath, trimmed), signal, fetcher, options.bridge);
    return { notice: `Created folder "${trimmed}".` };
  }, "Could not create folder. Check the backend and retry.");
}

async function removeEntry(name: string): Promise<boolean> {
  if (ctx.disposed() || !ctx.currentReady || ctx.currentReady.busy) return false;
  const invalid = validateListedName(name);
  if (invalid) { ctx.emitReady({ busy: false, notice: null, actionError: invalid }); return false; }
  return runMutation(async (signal, dirPath) => {
    const targetPath = joinFsPath(dirPath, name);
    await deleteFsEntry(targetPath, signal, fetcher, options.bridge);
    return {
      notice: `Deleted "${name}".`,
      updatePreview: (preview) => previewIsWithin(preview, targetPath) ? { kind: "idle" } : undefined,
    };
  }, "Could not delete entry. Check the backend and retry.");
}

async function renameEntry(fromName: string, toName: string): Promise<boolean> {
  if (ctx.disposed() || !ctx.currentReady || ctx.currentReady.busy) return false;
  const invalid = validateEntryName(toName, "New name");
  if (invalid) { ctx.emitReady({ busy: false, notice: null, actionError: invalid }); return false; }
  const cleanTo = toName.trim();
  if (fromName === cleanTo) {
    ctx.emitReady({ busy: false, notice: null, actionError: "New name must differ from the current name." });
    return false;
  }
  return runMutation(async (signal, dirPath) => {
    const guard = withoutReplacing(fetcher, options.bridge);
    try {
      await renameFsEntry(dirPath, fromName, cleanTo, signal, guard.fetcher, options.bridge);
    } catch (error) {
      const taken = guard.reason();
      throw taken ? new ApiError(taken, 409) : error;
    }
    const oldPath = joinFsPath(dirPath, fromName);
    const newPath = joinFsPath(dirPath, cleanTo);
    return {
      notice: `Renamed "${fromName}" to "${cleanTo}".`,
      updatePreview: (preview) => {
        if (!previewIsWithin(preview, oldPath)) return;
        const mediaKind = mediaKindFor(cleanTo);
        if (preview.kind !== "ready" || preview.path !== oldPath || preview.mediaKind !== mediaKind) return { kind: "idle" };
        const entry = preview.entry ? { ...preview.entry, name: cleanTo, ext: undefined } : undefined;
        return { ...preview, path: newPath, name: cleanTo, entry };
      },
    };
  }, "Could not rename entry. Check the backend and retry.");
}

async function batchDelete(names: readonly string[]): Promise<boolean> {
  if (!names.length) return false;
  return runMutation(async (signal, dirPath) => {
    const res = await batchDeleteFsEntries(dirPath, names, signal, fetcher, options.bridge);
    const notice = res.deleted.length
      ? `Deleted ${res.deleted.length} ${res.deleted.length === 1 ? "item" : "items"}.`
      : "";
    const actionError = res.failed.length ? `Could not delete: ${res.failed.join(", ")}` : null;
    return {
      notice,
      actionError,
      updatePreview: (preview) => res.deleted.some((name) => previewIsWithin(preview, joinFsPath(dirPath, name)))
        ? { kind: "idle" }
        : undefined,
    };
  }, "Could not delete selected items. Check the backend and retry.");
}

async function batchTransfer(mode: "copy" | "move", names: readonly string[], destDir: string,
  onTransferred?: (names: readonly string[]) => void): Promise<boolean> {
  if (!names.length) return false;
  return runMutation(async (signal, dirPath) => {
    const guard = withoutReplacing(fetcher, options.bridge);
    const res = await batchTransferFsEntries(mode, dirPath, names, destDir, signal, guard.fetcher, options.bridge);
    if (res.transferred.length) onTransferred?.(res.transferred);
    const verb = mode === "copy" ? "Copied" : "Moved";
    const notice = res.transferred.length
      ? `${verb} ${res.transferred.length} ${res.transferred.length === 1 ? "item" : "items"} to "${destDir.trim()}".`
      : "";
    const actionError = refusal(mode, res.failed, guard);
    return {
      notice,
      actionError,
      updatePreview: (preview) => mode === "move" && res.transferred.some((name) => previewIsWithin(preview, joinFsPath(dirPath, name)))
        ? { kind: "idle" }
        : undefined,
    };
  }, `Could not ${mode} selected items. Check the backend and retry.`);
}

  return { saveFile, mkdir, removeEntry, renameEntry, batchDelete, batchTransfer };
}
