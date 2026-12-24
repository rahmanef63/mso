import type { FsEntryMeta } from "./files-api.ts";
import type { FilesState } from "./files-controller-types.ts";
import type { createFilesController } from "./files-controller-impl.ts";

type FilesController = ReturnType<typeof createFilesController>;
import type { UploadProgressState } from "./files-extended-api.ts";
import type { FsUsageInfo } from "./files-extended-api.ts";
import type { FilesViewMode } from "./FilesChromeHeader.svelte";
import type { SortDir, SortField, UploadItem } from "./files-types.ts";

export type FilesActionsDeps = {
  readonly view: FilesState;
  selectedNames: ReadonlySet<string>;
  selectedName: string | null;
  readonly filteredEntries: readonly FsEntryMeta[];
  /** Phone layouts open on a tap; everywhere else a click selects and a double click opens. */
  readonly tapOpens?: boolean;
  creatingFolder: boolean;
  newFolderName: string;
  renamingName: string | null;
  renameDraft: string;
  confirmDeleteName: string | null;
  editing: boolean;
  editPath: string | null;
  draft: string;
  uploading: boolean;
  /** An upload waiting for a decision because these top-level names already exist here. */
  uploadClash: { items: UploadItem[]; names: string[]; dest?: string } | null;
  uploadCount: number;
  uploadProgress: UploadProgressState | null;
  dragActive: boolean;
  diskUsage: FsUsageInfo | null;
  usageLoading: boolean;
  openMenuName: string | null;
  sidebarOpen: boolean;
  viewMode: FilesViewMode;
  sortField: SortField;
  sortDir: SortDir;
  readonly newFolderInput: HTMLInputElement | undefined;
  readonly editorEl: HTMLTextAreaElement | undefined;
  readonly controller: FilesController | undefined;
  readonly winId: string | undefined;
  navigateHref: (winId: string | undefined, key: string, value: unknown) => void;
  onUndoEntry?: (entry: import("./files-undo.ts").FilesUndoEntry) => void;
};
