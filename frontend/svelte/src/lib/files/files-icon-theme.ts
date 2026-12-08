import type { FsEntryMeta } from "./files-api.ts";
import { ARCHIVE_EXTS } from "./files-ext-sets.ts";
import { entryBadgeText, entryExt, mediaKindFor } from "./files-entry-meta.ts";

export type EntryVisual =
  | { kind: "folder" }
  | { kind: "image"; gradient: string }
  | { kind: "audio"; gradient: string }
  | { kind: "video"; gradient: string }
  | { kind: "doc"; badge: string; color: string };

const IMAGE_GRADIENTS = [
  "linear-gradient(135deg, #ff6b8b, #d9486b)",
  "linear-gradient(135deg, #5ac8fa, #2b8be6)",
  "linear-gradient(135deg, #a78bfa, #6d55e5)",
  "linear-gradient(135deg, #34c759, #1f9d45)",
] as const;

function hashIndex(name: string, mod: number): number {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % mod;
}

export function entryVisualFor(entry: Pick<FsEntryMeta, "name" | "kind" | "ext" | "mime">): EntryVisual {
  if (entry.kind === "dir") return { kind: "folder" };
  const media = mediaKindFor(entry);
  if (media === "image") {
    return { kind: "image", gradient: IMAGE_GRADIENTS[hashIndex(entry.name, IMAGE_GRADIENTS.length)] };
  }
  if (media === "audio") {
    return { kind: "audio", gradient: "linear-gradient(135deg, #ff6a9a, #f52d55)" };
  }
  if (media === "video") {
    return { kind: "video", gradient: "linear-gradient(135deg, #8b5cf6, #4f46e5)" };
  }
  const ext = entryExt(entry);
  if (media === "pdf" || ext === "pdf") return { kind: "doc", badge: "PDF", color: "#ff3b30" };
  if (ARCHIVE_EXTS.has(ext) || ext === "dmg" || ext === "iso") {
    return { kind: "doc", badge: (ext || "ZIP").toUpperCase().slice(0, 4), color: "#8e8e93" };
  }
  if (media === "markdown") return { kind: "doc", badge: "MD", color: "#14b8a6" };
  if (media === "code") {
    const raw = (ext || "CODE").toUpperCase();
    const label = raw === "TSX" ? "TS" : raw === "JSX" ? "JS" : raw.slice(0, 4);
    return { kind: "doc", badge: label, color: "#8a5cf6" };
  }
  if (ext === "csv" || ext === "tsv") return { kind: "doc", badge: ext.toUpperCase(), color: "#10b981" };
  if (ext === "doc" || ext === "docx" || ext === "txt" || ext === "rtf") {
    return { kind: "doc", badge: "DOC", color: "#0a84ff" };
  }
  return { kind: "doc", badge: entryBadgeText(entry), color: "#0a84ff" };
}
