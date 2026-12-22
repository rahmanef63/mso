import { detectLanguage } from "./editor-api.ts";
import type { EditorTab, EditorWorkspaceSnapshot } from "./editor-tab-types.ts";

export function makeTab(path: string, overrides: Partial<EditorTab> = {}): EditorTab {
  return {
    path,
    language: detectLanguage(path),
    content: "",
    savedContent: "",
    dirty: false,
    loading: false,
    saving: false,
    error: null,
    notice: null,
    actionError: null,
    cursor: { ln: 1, col: 1 },
    isNew: false,
    conflict: false,
    eol: "\n",
    readOnly: null,
    ...overrides,
  };
}

type TabSnapshot = EditorWorkspaceSnapshot["tabs"][number];

export function toTabSnapshot(t: EditorTab): TabSnapshot {
  return {
    path: t.path, language: t.language, content: t.content, savedContent: t.savedContent,
    dirty: t.dirty, isNew: t.isNew, eol: t.eol, readOnly: t.readOnly,
  };
}

export function fromTabSnapshot(t: TabSnapshot): EditorTab {
  return makeTab(t.path, {
    language: t.language || detectLanguage(t.path),
    content: t.content, savedContent: t.savedContent, dirty: Boolean(t.dirty || t.isNew), isNew: Boolean(t.isNew),
    eol: t.eol ?? "\n", readOnly: t.readOnly ?? null,
  });
}
