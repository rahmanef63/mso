import { pathBaseName } from "./files-path-utils.ts";

export type FolderBookmark = {
  path: string;
  label: string;
};

const MAX_BOOKMARKS = 24;

export function bookmarkLabelFor(path: string): string {
  const clean = path.trim();
  if (!clean || clean === "~") return "Home";
  if (clean === "/") return "/";
  return pathBaseName(clean) || clean;
}

export function normalizeBookmarks(raw: unknown): FolderBookmark[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: FolderBookmark[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Partial<FolderBookmark>;
    if (typeof rec.path !== "string" || !rec.path.trim()) continue;
    const path = rec.path.trim();
    if (seen.has(path)) continue;
    seen.add(path);
    const label = typeof rec.label === "string" && rec.label.trim()
      ? rec.label.trim()
      : bookmarkLabelFor(path);
    out.push({ path, label });
    if (out.length >= MAX_BOOKMARKS) break;
  }
  return out;
}

export function isBookmarked(bookmarks: readonly FolderBookmark[], path: string): boolean {
  const target = path.trim();
  return target.length > 0 && bookmarks.some((b) => b.path === target);
}

export function toggleBookmark(
  bookmarks: readonly FolderBookmark[],
  path: string,
  label?: string,
): FolderBookmark[] {
  const clean = path.trim();
  if (!clean) return [...bookmarks];
  if (bookmarks.some((b) => b.path === clean)) {
    return bookmarks.filter((b) => b.path !== clean);
  }
  const next: FolderBookmark = {
    path: clean,
    label: label?.trim() || bookmarkLabelFor(clean),
  };
  return [next, ...bookmarks].slice(0, MAX_BOOKMARKS);
}

export function removeBookmark(
  bookmarks: readonly FolderBookmark[],
  path: string,
): FolderBookmark[] {
  return bookmarks.filter((b) => b.path !== path);
}
