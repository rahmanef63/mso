/** Preserve an explicit zero when a caller asks for task status without past messages. */
export function taskHistoryLength(value: unknown): number {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return 10;
  const length = Math.trunc(Number(value));
  return Number.isFinite(length) ? Math.max(0, Math.min(100, length)) : 10;
}
