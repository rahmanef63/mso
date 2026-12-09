import type { FsEntryMeta } from "./files-api.ts";
import { entryVisualFor } from "./files-icon-theme.ts";

export type StorageBucket = {
  id: string;
  label: string;
  bytes: number;
  count: number;
  ratio: number;
  color: string;
};

export type StorageSummary = {
  totalFileBytes: number;
  fileCount: number;
  dirCount: number;
  largestFiles: FsEntryMeta[];
  buckets: StorageBucket[];
};

const BUCKET_META: Record<string, { label: string; color: string }> = {
  media: { label: "Media", color: "#ff375f" },
  document: { label: "Documents", color: "#0a84ff" },
  archive: { label: "Archives", color: "#ff9f0a" },
  code: { label: "Code", color: "#af52de" },
  other: { label: "Other", color: "#64d2ff" },
};

function bucketKeyFor(entry: FsEntryMeta): keyof typeof BUCKET_META {
  const visual = entryVisualFor(entry);
  if (visual.kind === "image" || visual.kind === "audio" || visual.kind === "video") return "media";
  const badge = visual.kind === "doc" ? visual.badge.toUpperCase() : "";
  if (badge === "ZIP") return "archive";
  if (["TS", "JS", "PY", "RS", "GO", "SH", "CSS", "HTML", "JSON", "YAML", "YML"].includes(badge)) return "code";
  if (["PDF", "DOC", "TXT", "MD", "CSV"].includes(badge)) return "document";
  return "other";
}

export function computeFolderStorageSummary(
  entries: readonly FsEntryMeta[],
  topLimit = 8,
): StorageSummary {
  let totalFileBytes = 0;
  let fileCount = 0;
  let dirCount = 0;
  const files: FsEntryMeta[] = [];
  const totals = new Map<string, { bytes: number; count: number }>();

  for (const entry of entries) {
    if (entry.kind === "dir") {
      dirCount += 1;
      continue;
    }
    fileCount += 1;
    const size = Math.max(0, Number.isFinite(entry.size) ? entry.size : 0);
    totalFileBytes += size;
    files.push(entry);
    const key = bucketKeyFor(entry);
    const prev = totals.get(key) ?? { bytes: 0, count: 0 };
    totals.set(key, { bytes: prev.bytes + size, count: prev.count + 1 });
  }

  files.sort((a, b) => (b.size || 0) - (a.size || 0) || a.name.localeCompare(b.name));

  const buckets: StorageBucket[] = [...totals.entries()]
    .map(([id, agg]) => ({
      id,
      label: BUCKET_META[id]?.label ?? "Other",
      bytes: agg.bytes,
      count: agg.count,
      ratio: totalFileBytes > 0 ? agg.bytes / totalFileBytes : 0,
      color: BUCKET_META[id]?.color ?? "#64d2ff",
    }))
    .filter((b) => b.count > 0)
    .sort((a, b) => b.bytes - a.bytes || b.count - a.count);

  return {
    totalFileBytes,
    fileCount,
    dirCount,
    largestFiles: files.slice(0, topLimit),
    buckets,
  };
}
