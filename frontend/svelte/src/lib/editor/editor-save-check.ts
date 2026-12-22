import { ApiError, type ShellBridge } from "../files/files-api.ts";
import { checkDisk } from "../files/files-disk-check.ts";
import type { EditorTab } from "./editor-tab-types.ts";

export const editorErrorText = (error: unknown, fallback: string): string =>
  error instanceof ApiError ? error.message : fallback;

/** The tab state to show when a plain save would replace content the tab never loaded, else null. */
export async function saveConflict(
  tab: EditorTab, signal: AbortSignal, fetcher: typeof fetch, bridge?: ShellBridge,
): Promise<Partial<EditorTab> | null> {
  const verdict = await checkDisk(tab.path, tab.isNew ? null : tab.savedContent, signal, fetcher, bridge);
  if (verdict !== "changed") return null;
  return {
    saving: false, conflict: true, actionError: tab.isNew
      ? "Not saved: a file with this name already exists."
      : "Not saved: this file changed on disk after you opened it.",
  };
}
