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

  function activateChild(row: BranchRow, event: MouseEvent, open?: (path: string) => void) {
    const action = pickAction(event, { again: active === row.fullPath });
    active = row.fullPath;
    if (action === "open") open?.(row.fullPath);
  }

  function arrow(event: KeyboardEvent, row: BranchRow) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const right = event.key === "ArrowRight";
    const current = (event.currentTarget as HTMLElement).closest("li");
    if (right && row.entry.kind !== "dir") return;
    if (expanded.has(row.fullPath) !== right) {
      if (validateListedName(row.entry.name)) return;
      toggle(row.fullPath);
    } else if (right) {
      const child = current?.nextElementSibling;
      if (child?.getAttribute("data-finder-parent") === row.fullPath) child.querySelector<HTMLElement>(".entry-row")?.focus();
    } else {
      let parent = current?.previousElementSibling;
      while (parent && parent.getAttribute("data-finder-path") !== row.parentPath) parent = parent.previousElementSibling;
      parent?.querySelector<HTMLElement>(".entry-row")?.focus();
    }
    event.preventDefault();
  }

  return {
    rows, toggle, status, expanded, activateChild, arrow,
    get active() { return active; },
    clear() { active = null; },
    dispose: branches.dispose,
  };
}
