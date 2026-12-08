import type { FsEntryMeta } from "./files-api.ts";
import { joinFsPath } from "./files-path-utils.ts";

export type ShelfItem = {
  path: string;
  name: string;
  kind: "file" | "dir";
  sourceDir: string;
};

const MAX_SHELF_ITEMS = 100;

export function addShelfItems(
  current: readonly ShelfItem[],
  dirPath: string,
  entries: readonly Pick<FsEntryMeta, "name" | "kind">[],
): ShelfItem[] {
  const seen = new Set(current.map((item) => item.path));
  const next = [...current];
  for (const entry of entries) {
    if (next.length >= MAX_SHELF_ITEMS) break;
    const path = joinFsPath(dirPath, entry.name);
    if (seen.has(path)) continue;
    seen.add(path);
    next.push({
      path,
      name: entry.name,
      kind: entry.kind,
      sourceDir: dirPath,
    });
  }
  return next;
}

export function removeShelfItem(
  current: readonly ShelfItem[],
  path: string,
): ShelfItem[] {
  return current.filter((item) => item.path !== path);
}

export function canDeliverShelfItem(
  item: ShelfItem,
  destDir: string,
  mode: "copy" | "move",
): { ok: boolean; reason?: string } {
  const cleanDest = destDir.trim().replace(/\/+$/, "") || "/";
  const cleanSource = item.sourceDir.trim().replace(/\/+$/, "") || "/";
  const cleanItem = item.path.trim().replace(/\/+$/, "") || "/";
  if (mode === "move" && cleanDest === cleanSource) {
    return { ok: false, reason: "Already in this folder" };
  }
  if (item.kind === "dir" && (cleanDest === cleanItem || cleanDest.startsWith(`${cleanItem}/`))) {
    return { ok: false, reason: "Cannot transfer a folder into itself" };
  }
  return { ok: true };
}

export function normalizeShelfItems(raw: unknown): ShelfItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ShelfItem[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_SHELF_ITEMS)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Partial<ShelfItem>;
    if (typeof rec.path !== "string" || !rec.path || seen.has(rec.path)) continue;
    if (typeof rec.name !== "string" || !rec.name) continue;
    if (rec.kind !== "file" && rec.kind !== "dir") continue;
    if (typeof rec.sourceDir !== "string" || !rec.sourceDir) continue;
    seen.add(rec.path);
    out.push({ path: rec.path, name: rec.name, kind: rec.kind, sourceDir: rec.sourceDir });
  }
  return out;
}
