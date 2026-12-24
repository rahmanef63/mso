/** One selection rule for lists of openable things: a click selects, a double click opens.
 *  Touch has no double click, so a tap opens there and the checkbox selects. */
export type PickAction = "open" | "select" | "toggle" | "range";

export type PickEvent = Pick<MouseEvent, "detail" | "ctrlKey" | "metaKey" | "shiftKey"> & { pointerType?: string };

export function pickAction(event: PickEvent | undefined, opts: { tapOpens?: boolean; again?: boolean } = {}): PickAction {
  // No event (a menu command) or detail 0 (Enter, Space, assistive tech) means "open this".
  if (!event) return "open";
  if (event.ctrlKey || event.metaKey) return "toggle";
  if (event.shiftKey) return "range";
  if (event.detail === 0 || opts.tapOpens || event.pointerType === "touch") return "open";
  // `again` guards a list that moved between the clicks: both must land on the same item.
  return event.detail >= 2 && opts.again !== false ? "open" : "select";
}

/** Keys between the anchor and the clicked item, in list order. No anchor picks the item alone. */
export function rangeKeys(order: readonly string[], anchor: string | null, key: string): string[] {
  const to = order.indexOf(key), from = anchor === null ? -1 : order.indexOf(anchor);
  if (to < 0) return [];
  return from < 0 ? [key] : order.slice(Math.min(from, to), Math.max(from, to) + 1);
}
