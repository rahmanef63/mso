import type { PathCrumb } from "./FilesChromeHeader.svelte";

/** Collapse repeated separators and drop a trailing one, keeping `/` and `~` intact. */
export function normalizeFsPath(raw: string): string {
  if (!raw) return "";
  const collapsed = raw.replace(/\/{2,}/g, "/");
  if (collapsed === "/" || collapsed === "~") return collapsed;
  return collapsed.endsWith("/") ? collapsed.slice(0, -1) : collapsed;
}

/** Join a directory and an entry name into exactly one absolute pathname.
 *  Idempotent: joining an already-absolute path returns it unchanged, so a
 *  caller that re-joins (List rows, the entry pane, and the manager all did)
 *  cannot produce `/a//a//a/notes.txt`.
 *  Only `/...` and `~/...` are absolute. A name like `~cache` or `~` is a
 *  legal entry name and must still be joined onto the directory. */
export function joinFsPath(dir: string, name: string): string {
  if (name.startsWith("/") || name.startsWith("~/")) return normalizeFsPath(name);
  if (!dir || dir === "/") return normalizeFsPath(`/${name}`);
  return normalizeFsPath(`${dir}/${name}`);
}

export function pathBaseName(raw: string): string {
  const clean = normalizeFsPath(raw);
  if (!clean || clean === "/" || clean === "~") return clean;
  const idx = clean.lastIndexOf("/");
  return idx === -1 ? clean : clean.slice(idx + 1);
}

export function validateNewFolderName(raw: string, entries: readonly { name: string }[]): string | null {
  const invalid = validateEntryName(raw);
  if (invalid) return invalid;
  const trimmed = raw.trim();
  return entries.some((entry) => entry.name === trimmed) ? "A file or folder with this name already exists." : null;
}

export function validateEntryName(raw: string, label = "Folder"): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return `${label} name is required.`;
  if (trimmed === "." || trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("\0")) {
    return `${label} name must be a single segment without slashes or "..".`;
  }
  return null;
}

/** For a name that came from a listing: it exists, so it is only checked for being one path
 *  segment. It is never trimmed, because "report " and "report" are two different files. */
export function validateListedName(raw: string, label = "Entry"): string | null {
  if (!raw) return `${label} name is required.`;
  if (raw === "." || raw === ".." || raw.includes("/") || raw.includes("\0")) {
    return `${label} name must be a single segment without slashes or "..".`;
  }
  return null;
}

/** Breadcrumb trail anchored on a real readable root.
 *  `/` and `/home` are never readable roots: `resolveRoots()` returns home plus
 *  the configured roots only, and the backend fails anything else closed with
 *  "not_found". Emitting a crumb for those produces a control that always 404s,
 *  so the trail starts at the longest root that prefixes the current path. */
export function buildPathSegments(
  rawPath: string,
  roots: readonly { label: string; path: string }[] = [],
): PathCrumb[] {
  const raw = rawPath || "~";
  const anchor = pickRootAnchor(raw, roots);
  if (!anchor) {
    // No known root prefixes this path (unknown or unlisted location). `~` is the
    // only target the backend always resolves, so anchor there instead of emitting
    // a crumb that is guaranteed to 404.
    return [{ label: "Home", path: "~" }];
  }
  const crumbs: PathCrumb[] = [{ label: anchor.label, path: anchor.path }];
  const rel = raw.slice(anchor.path.length).split("/").filter(Boolean);
  let acc = anchor.path === "/" ? "" : anchor.path;
  for (const part of rel) {
    acc = `${acc}/${part}`;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}

function pickRootAnchor(
  raw: string,
  roots: readonly { label: string; path: string }[],
): { label: string; path: string } | null {
  let best: { label: string; path: string } | null = null;
  for (const root of roots) {
    if (!root.path || root.path === "/") continue;
    const hit = raw === root.path || raw.startsWith(`${root.path}/`);
    if (hit && (!best || root.path.length > best.path.length)) best = { label: root.label, path: root.path };
  }
  return best;
}
