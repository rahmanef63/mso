import type { FsEntryMeta } from "./files-api.ts";
import type { FilesState } from "./files-controller-types.ts";
import type { SortDir, SortField } from "./files-meta.ts";
import { decodeFileText } from "./files-text-format.ts";
import { joinFsPath } from "./files-path-utils.ts";
import type { FilesActionsDeps } from "./files-actions-types.ts";
import { normalizeViewMode, type FilesViewMode } from "./files-view-modes.ts";
import { pickAction, rangeKeys } from "../shell/pick-gesture.ts";

export { normalizeViewMode, viewModeLabel } from "./files-view-modes.ts";

export function isDraftDirty(view: FilesState, editing: boolean, editPath: string | null, draft: string): boolean {
  return editing && view.kind === "ready" && view.preview.kind === "ready"
    && view.preview.path === editPath && draft !== decodeFileText(view.preview.content).text;
}

export function createSelectActions(deps: FilesActionsDeps) {function setMode(next: FilesViewMode): void {
  // Persist for the next mount and update the live state: the reactive view mode is
  // read only once at mount, so persisting alone leaves the toolbar aria-pressed
  // and the rendered grid stale until the window is reopened.
  const mode = normalizeViewMode(next);
  deps.navigateHref(deps.winId, "files.viewMode", mode);
  deps.viewMode = mode;
}

/** True while an unsaved quick edit is open. Anything that would drop the draft asks this first. */
function draftHeld(): boolean {
  const view = deps.view;
  if (!isDraftDirty(view, deps.editing, deps.editPath, deps.draft)) return false;
  deps.controller?.setNotice("Save or cancel your unsaved edit first.");
  return true;
}

function openFile(target: FsEntryMeta | string, listed?: FsEntryMeta): void {
  if (!draftHeld()) void deps.controller?.openFile(target, listed);
}
function goParent(): void {
  if (!draftHeld()) void deps.controller?.goParent();
}
function refresh(): void {
  if (!draftHeld()) void deps.controller?.refresh();
}

function closePreview(): void {
  if (draftHeld()) return;
  deps.editing = false;
  deps.editPath = null;
  deps.controller?.closePreview();
}

function navigateTo(nextPath: string): void {
  if (draftHeld()) return;
  deps.sidebarOpen = false;
  deps.openMenuName = null;
  // A different folder has a different set of rows, so the old selection cannot
  // stay actionable: clear it before the new listing lands.
  deps.selectedNames = new Set();
  deps.selectedName = null;
  deps.navigateHref(deps.winId, "files.path", nextPath);
  void deps.controller?.openDir(nextPath);
}

function handleOpenResult(path: string, kind?: "dir" | "file"): void {
  if (kind === "dir") navigateTo(path);
  else openFile(path);
}

function toggleSelect(name: string): void {
  const next = new Set(deps.selectedNames);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  deps.selectedNames = next;
  // Keep the single-selection cursor in step with the set: a removed name must not
  // linger as "selected" in row styling or preview targeting.
  deps.selectedName = next.has(name) ? name : [...next][0] ?? null;
}

/** Selection box and drag start both replace the whole set; the last name is where Shift continues from. */
function selectNames(names: readonly string[]): void {
  deps.selectedNames = new Set(names);
  deps.selectedName = names.at(-1) ?? null;
}

function toggleSelectAll(): void {
  deps.selectedNames = deps.selectedNames.size === deps.filteredEntries.length && deps.filteredEntries.length > 0
    ? new Set() : new Set(deps.filteredEntries.map((e) => e.name));
}

function handleSortColumn(field: SortField): void {
  if (deps.sortField === field) deps.sortDir = deps.sortDir === "asc" ? "desc" : "asc";
  else { deps.sortField = field; deps.sortDir = "asc"; }
}

function handleActivateEntry(entry: FsEntryMeta, event?: MouseEvent): void {
  const action = pickAction(event, { tapOpens: deps.tapOpens, again: deps.selectedName === entry.name });
  if (action === "toggle") { toggleSelect(entry.name); return; }
  if (action === "range") {
    // The anchor stays put, so a second Shift click resizes the same range.
    deps.selectedNames = new Set(rangeKeys(deps.filteredEntries.map((e) => e.name), deps.selectedName, entry.name));
    deps.selectedName ??= entry.name;
    return;
  }
  if (action === "select") {
    const current = deps.view;
    if (current.kind === "ready" && current.preview.kind !== "idle"
      && current.preview.path !== joinFsPath(current.path, entry.name)) {
      // An open inspector follows a single selection. A closed one stays closed.
      if (draftHeld()) return;
      deps.editing = false;
      deps.editPath = null;
      if (entry.kind === "dir") deps.controller?.closePreview();
      else void deps.controller?.openFile(entry);
    }
    deps.openMenuName = null;
    selectNames([entry.name]);
    return;
  }
  if (draftHeld()) return;
  deps.selectedName = entry.name;
  deps.openMenuName = null;
  const view = deps.view;
  if (view.kind !== "ready") return;
  if (entry.kind === "dir") navigateTo(joinFsPath(view.path, entry.name));
  else openFile(entry);
}

  return {
    setMode, closePreview, navigateTo, handleOpenResult, toggleSelect, selectNames,
    toggleSelectAll, handleSortColumn, handleActivateEntry, draftHeld, openFile, goParent, refresh,
  };
}
