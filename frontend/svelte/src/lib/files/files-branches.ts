import { SvelteMap } from "svelte/reactivity";
import { listDirectory, type FsEntryMeta } from "./files-api.ts";
import { thumbnailFolder } from "./FileThumbnail.svelte";
import { joinFsPath } from "./files-path-utils.ts";

export type BranchRow = {
  entry: FsEntryMeta;
  parentPath: string;
  fullPath: string;
  depth: number;
  folder: ReturnType<typeof thumbnailFolder>;
};

type Listing = {
  folder: BranchRow["folder"];
  entries?: FsEntryMeta[];
  status: "loading" | "ready" | "error";
};

// One lifetime per root. Sibling disclosures can load concurrently.
export function folderBranches(root: string) {
  const controller = new AbortController();
  const folders = new SvelteMap<string, Listing>();
  const rootFolder = thumbnailFolder(root);

  async function load(path: string) {
    const old = folders.get(path);
    if (old && old.status !== "error") return;
    const folder = old?.folder ?? thumbnailFolder(path);
    const { signal } = controller;
    folders.set(path, { folder, status: "loading" });
    try {
      const { entries } = await listDirectory(path, signal);
      if (!signal.aborted) folders.set(path, { folder, entries, status: "ready" });
    } catch {
      if (!signal.aborted) folders.set(path, { folder, status: "error" });
    }
  }

  function rows(path: string, items: readonly FsEntryMeta[], depth: number): BranchRow[] {
    const folder = depth ? folders.get(path)?.folder : rootFolder;
    if (!folder) return [];
    return items.map(entry => ({
      entry, parentPath: path, fullPath: joinFsPath(path, entry.name), depth, folder,
    }));
  }

  return { load, rows, folders, dispose: () => controller.abort() };
}
