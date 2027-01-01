import { untrack } from "svelte";
import { createFilesController, type FilesState } from "./files-controller.ts";
import { filterAndSortEntries, visibleFileSelection, type SortDir, type SortField } from "./files-meta.ts";
import { rangeKeys, pickAction } from "../shell/pick-gesture.ts";
import { joinFsPath } from "./files-path-utils.ts";
import type { FsEntryMeta } from "./files-api.ts";

// Owned by the Files window, not by the primary listing. Opening a primary
// folder temporarily unmounts both lists while its controller loads.
export class SplitDirectory {
  view = $state.raw<FilesState>({ kind: "loading", path: "~" });
  mode = $state<"list" | "grid">("list");
  query = $state("");
  hidden = $state(true);
  field = $state<SortField>("name");
  direction = $state<SortDir>("asc");
  names = $state.raw<ReadonlySet<string>>(new Set());
  anchor = $state<string | null>(null);
  history = $state.raw<string[]>([]);
  index = $state(-1);
  entries = $derived(this.view.kind === "ready" ? filterAndSortEntries(this.view.entries, {
    query: this.query, showHidden: this.hidden, sort: { field: this.field, dir: this.direction },
  }) : []);
  selected = $derived(visibleFileSelection(this.entries, this.names));
  ctrl?: ReturnType<typeof createFilesController>;
  private target: number | null = null;

  mount(path: string, onPath: (path: string) => void) {
    const ctrl = this.ctrl = createFilesController(next => {
      this.view = next;
      if (next.kind !== "ready") return;
      if (this.target !== null && this.history[this.target] === next.path) this.index = this.target;
      if (this.history[this.index] !== next.path) {
        this.history = [...this.history.slice(0, this.index + 1), next.path].slice(-40);
        this.index = this.history.length - 1;
      }
      this.target = null;
      this.names = visibleFileSelection(next.entries, this.names);
      if (!this.anchor || !this.names.has(this.anchor)) this.anchor = null;
      onPath(next.path);
    }, { initialPath: path });
    void ctrl.openDir(path);
    return () => ctrl.dispose();
  }

  navigate = (path: string, index: number | null = null) => {
    this.target = index;
    this.query = "";
    this.select([]);
    void this.ctrl?.openDir(path);
  };

  step(delta: number) {
    const index = this.index + delta;
    if (this.history[index]) this.navigate(this.history[index], index);
  }

  up() {
    if (this.view.kind === "ready" && this.view.parent) this.navigate(this.view.parent);
  }

  sort = (field: SortField) => {
    this.direction = this.field === field && this.direction === "asc" ? "desc" : "asc";
    this.field = field;
  };

  select = (names: string[]) => {
    this.names = new Set(names);
    this.anchor = names.at(-1) ?? null;
  };

  toggle = (name: string) => {
    this.select(this.selected.has(name) ? [...this.selected].filter(n => n !== name) : [...this.selected, name]);
  };

  activate(entry: FsEntryMeta, event: MouseEvent | undefined, tapOpens: boolean, preview: (path: string, entry: FsEntryMeta) => void) {
    const action = pickAction(event, { tapOpens, again: this.anchor === entry.name });
    if (action === "toggle") return this.toggle(entry.name);
    if (action === "select") return this.select([entry.name]);
    if (action === "range") {
      this.names = new Set(rangeKeys(this.entries.map(e => e.name), this.anchor, entry.name));
      this.anchor ??= entry.name;
      return;
    }
    const path = joinFsPath(this.view.path, entry.name);
    if (entry.kind === "dir") this.navigate(path);
    else preview(path, entry);
  }
}

// Recreate only when opening a split, not on each active-pane change.
export function splitSession(open: () => boolean, initial: () => string, update: (path: string) => void, refresh: () => number) {
  const enabled = $derived(open());
  const pane = $derived(enabled ? new SplitDirectory() : null);
  $effect(() => {
    const directory = pane;
    if (directory) return untrack(() => directory.mount(initial(), update));
  });
  $effect(() => {
    refresh();
    untrack(() => { void pane?.ctrl?.refresh(); });
  });
  return () => pane;
}
