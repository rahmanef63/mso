import { detectShellBridge, type ShellBridge } from "../shell-bridge.ts";
import { renameFsEntry } from "./files-batch-api.ts";
import { copyFsEntry, moveFsEntry, validateFsPath } from "./files-ops-api.ts";
import { joinFsPath } from "./files-path-utils.ts";
import type { RenameStep } from "./files-batch-rename.ts";
import { canDeliverShelfItem, type ShelfItem } from "./files-shelf.ts";
import type { FilesUndoEntry, UndoMovePair } from "./files-undo.ts";

export async function executeBatchRename(
  dir: string,
  steps: readonly RenameStep[],
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<{ applied: UndoMovePair[]; failed: string[] }> {
  const applied: UndoMovePair[] = [];
  const failed: string[] = [];
  for (const step of steps) {
    if (signal.aborted) break;
    try {
      await renameFsEntry(dir, step.from, step.to, signal, fetcher, bridge);
      applied.push({ from: step.from, to: step.to });
    } catch {
      failed.push(step.from);
    }
  }
  return { applied, failed };
}

export async function executeShelfTransfer(
  mode: "copy" | "move",
  items: readonly ShelfItem[],
  destDir: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<{ transferred: UndoMovePair[]; transferredPaths: string[]; skipped: string[]; failed: string[] }> {
  const cleanDest = validateFsPath(destDir, "Destination folder");
  const fn = mode === "copy" ? copyFsEntry : moveFsEntry;
  const transferred: UndoMovePair[] = [];
  const transferredPaths: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const item of items) {
    if (signal.aborted) break;
    const verdict = canDeliverShelfItem(item, cleanDest, mode);
    if (!verdict.ok) {
      skipped.push(item.name);
      continue;
    }
    const target = joinFsPath(cleanDest, item.name);
    try {
      await fn(item.path, target, signal, fetcher, bridge);
      transferred.push({ from: item.path, to: target });
      transferredPaths.push(item.path);
    } catch {
      failed.push(item.name);
    }
  }
  return { transferred, transferredPaths, skipped, failed };
}

export async function executeUndoEntry(
  entry: FilesUndoEntry,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  bridge: ShellBridge = detectShellBridge(),
): Promise<{ applied: number; failed: string[] }> {
  let applied = 0;
  const failed: string[] = [];
  for (const pair of entry.pairs) {
    if (signal.aborted) break;
    try {
      if (entry.kind === "rename") {
        await renameFsEntry(entry.dir, pair.from, pair.to, signal, fetcher, bridge);
      } else {
        await moveFsEntry(pair.from, pair.to, signal, fetcher, bridge);
      }
      applied += 1;
    } catch {
      failed.push(pair.from);
    }
  }
  return { applied, failed };
}
