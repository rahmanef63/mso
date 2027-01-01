import { SvelteSet } from "svelte/reactivity";
import { pickAction } from "../shell/pick-gesture.ts";
import { folderBranches, type BranchRow } from "./files-branches.ts";
import type { FsEntryMeta } from "./files-api.ts";
import { filterAndSortEntries, isHiddenEntry } from "./files-entry-meta.ts";
import type { SortSpec } from "./files-types.ts";
import { validateListedName } from "./files-path-utils.ts";

// One controller per directory snapshot, as in the Tree and Columns views.
// Only roots participate in the current directory's name-based file operations.
export function finderDisclosure(root: string) {
  const branches = folderBranches(root);
  const expanded = new SvelteSet<string>();
  let active = $state<string | null>(null);
  let preview: string | null | undefined;

  function previewChanged(path: string | null | undefined, visible: BranchRow[] | null,
    focus: (fullPath: string, index: number) => void) {
    const previous = preview;
    preview = path;
    if (!previous || path || previous !== active || !visible || document.activeElement !== document.body) return;
    const index = visible.findIndex(item => item.fullPath === previous);
    if (index >= 0) focus(previous, index);
  }

  function rows(entries: readonly FsEntryMeta[], showHidden: boolean, sort: SortSpec) {
    const result: BranchRow[] = [];
    function visit(parent: string, items: readonly FsEntryMeta[], depth: number) {
      for (const row of branches.rows(parent, items, depth)) {
        result.push(row);
        if (row.entry.kind !== "dir" || !expanded.has(row.fullPath)) continue;
        const listing = branches.folders.get(row.fullPath);
        if (!listing?.entries) continue;
        const children = filterAndSortEntries(listing.entries, { showHidden, sort });
        visit(row.fullPath, children.filter(child => !validateListedName(child.name)), depth + 1);
      }
    }
    visit(root, entries, 0);
    return result;
  }

  function toggle(path: string) {
    if (expanded.delete(path)) {
      if (active?.startsWith(path + "/")) active = null;
      return;
    }
    expanded.add(path);
    void branches.load(path);
  }

  function status(path: string, showHidden: boolean) {
    if (!expanded.has(path)) return "";
    const folder = branches.folders.get(path);
    if (folder?.status === "loading") return "Loading…";
    if (folder?.status === "error") return "Could not load folder";
    return folder?.entries?.some(entry => !validateListedName(entry.name)
      && (showHidden || !isHiddenEntry(entry))) ? "" : "Empty folder";
  }

  function activateChild(row: BranchRow, event: MouseEvent | undefined, open?: (path: string) => void) {
    const action = pickAction(event, { again: active === row.fullPath });
    active = row.fullPath;
    if (action === "open") open?.(row.fullPath);
  }

  // Move through the projected rows, including entries outside the mounted slice.
  // The directory shortcuts only know root basenames, so handle these keys locally.
  function arrow(event: KeyboardEvent, row: BranchRow, index: number, visible: BranchRow[] | null,
    select: (names: string[]) => void, focus: (path: string, index: number) => void) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const key = event.key;
    let target = index;
    if (key === "ArrowRight" && row.entry.kind === "dir" && !validateListedName(row.entry.name)) {
      if (!expanded.has(row.fullPath)) toggle(row.fullPath);
      else if (visible?.[index + 1]?.parentPath === row.fullPath) target++;
    } else if (key === "ArrowLeft") {
      if (expanded.has(row.fullPath)) toggle(row.fullPath);
      else if (visible && row.depth) target = visible.findIndex(item => item.fullPath === row.parentPath);
    } else if (!visible) return;
    else if (key === "ArrowDown") target++;
    else if (key === "ArrowUp") target--;
    else if (key === "Home") target = 0;
    else if (key === "End") target = visible.length - 1;
    else return;
    event.preventDefault();
    const next = visible?.[target];
    if (target === index || !next) return;
    active = next.depth ? next.fullPath : null;
    select(next.depth ? [] : [next.entry.name]);
    focus(next.fullPath, target);
  }

  return {
    rows, toggle, status, expanded, activateChild, arrow, previewChanged,
    get active() { return active; },
    clear() { active = null; },
    dispose: branches.dispose,
  };
}
