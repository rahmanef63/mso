export type DatedEntry = { mtime?: number };

export type DateGroup<T> = { id: string; label: string; entries: T[] };

const DAY = 86_400_000;

/** Windows Explorer group labels. Empty label means the grid stays flat. */
export function groupByRecency<T extends DatedEntry>(entries: readonly T[], now = Date.now()): DateGroup<T>[] {
  if (entries.length === 0 || entries.every((entry) => !entry.mtime)) {
    return [{ id: "all", label: "", entries: [...entries] }];
  }
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const bands = [
    { id: "today", label: "Today", from: today },
    { id: "yesterday", label: "Yesterday", from: today - DAY },
    { id: "week", label: "Earlier this week", from: today - 6 * DAY },
    { id: "last", label: "Last week", from: today - 13 * DAY },
    { id: "older", label: "Older", from: 0 },
  ];
  const buckets = new Map(bands.map((band) => [band.id, [] as T[]]));
  for (const entry of entries) {
    const when = entry.mtime ?? 0;
    const band = bands.find((item) => when >= item.from) ?? bands[bands.length - 1];
    buckets.get(band.id)?.push(entry);
  }
  return bands
    .map((band) => ({ id: band.id, label: band.label, entries: buckets.get(band.id) ?? [] }))
    .filter((group) => group.entries.length > 0);
}
