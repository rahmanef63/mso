import type { CursorPos } from "./editor-api.ts";
import type { ShellBridge } from "../files/files-api.ts";
import type { LineEnding } from "../files/files-text-format.ts";

export type EditorTab = {
  path: string;
  language: string;
  content: string;
  savedContent: string;
  dirty: boolean;
  loading: boolean;
  saving: boolean;
  error: string | null;
  notice: string | null;
  actionError: string | null;
  cursor: CursorPos;
  isNew: boolean;
  /** The disk holds content this tab never loaded, so a save needs an explicit overwrite. */
  conflict: boolean;
  eol: LineEnding;
  /** Why the tab cannot be edited, or null when it can. */
  readOnly: string | null;
};

export type MultiTabState = {
  tabs: EditorTab[];
  activePath: string | null;
  anyDirty: boolean;
  globalError: string | null;
};

export type EditorWorkspaceSnapshot = {
  tabs: Array<Pick<EditorTab, "path" | "language" | "content" | "savedContent" | "dirty" | "isNew">
    & Partial<Pick<EditorTab, "eol" | "readOnly">>>;
  activePath: string | null;
};

export type MultiTabOptions = {
  fetcher?: typeof fetch;
  bridge?: ShellBridge;
  onDirtyChange?: (dirty: boolean) => void;
};
