import type { FilesPresentation } from "../shell/shell-design.ts";

// "columns" was already saved as Details. Keep old windows intact when adding folder columns.
export const FILE_VIEWS = {
  grid: { label: "Icons", path: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z", detail: "Icon grid layout" },
  list: { label: "List", path: "M4 6h16M4 12h16M4 18h16", detail: "Four-column list" },
  browser: { label: "Columns", path: "M3 5h18v14H3zM9 5v14M15 5v14", detail: "Browse adjacent folders" },
  gallery: { label: "Gallery", path: "M3 4h18v11H3zM4 19h3m3 0h4m3 0h3", detail: "Large preview and thumbnail strip" },
  columns: { label: "Details", path: "M4 5h16v14H4zM10 5v14M4 12h16", detail: "Full details table with sortable headers" },
  tree: { label: "Tree", path: "M5 5v14M5 9h5M5 15h5M10 9h9M10 15h9", detail: "Expand folders inline in place" },
} as const;

export type FilesViewMode = keyof typeof FILE_VIEWS;
const modes = Object.keys(FILE_VIEWS) as FilesViewMode[];
const basicModes = modes.filter((mode) => mode !== "browser" && mode !== "gallery");

export function modesFor(variant?: FilesPresentation): readonly FilesViewMode[] {
  return variant === "finder" || variant === "ios-files" ? modes : basicModes;
}

export function normalizeViewMode(raw: unknown): FilesViewMode {
  return typeof raw === "string" && Object.hasOwn(FILE_VIEWS, raw) ? raw as FilesViewMode : "list";
}

export function viewModeLabel(mode: FilesViewMode) {
  return FILE_VIEWS[mode].label;
}
