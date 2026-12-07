/**
 * Display budget for the media Markdown preview.
 *
 * The transport caps the source at 512 KiB, but block count is bounded only by
 * that text: a file of four-byte heading lines can yield six figures of blocks
 * and a DOM far larger than the file. The parser is fast; the render is what
 * must stay predictable, so the budget is applied to the block list before the
 * template loops over it.
 */
export const MAX_MEDIA_MARKDOWN_BLOCKS = 500;

export type BudgetedBlocks<T> = { blocks: T[]; truncated: boolean };

export function budgetMarkdownBlocks<T>(
  blocks: readonly T[],
  max = MAX_MEDIA_MARKDOWN_BLOCKS,
): BudgetedBlocks<T> {
  if (!Number.isInteger(max) || max < 1) throw new Error("max must be a positive integer");
  if (blocks.length <= max) return { blocks: [...blocks], truncated: false };
  return { blocks: blocks.slice(0, max), truncated: true };
}
