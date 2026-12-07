/**
 * CSV/TSV preview parser, stricter than v1's line split.
 *
 * v1 split on newlines before parsing quotes, so a quoted field containing a
 * newline broke the row. This parser is a small state machine over the capped
 * preview text: quoted separators and newlines are data, doubled quotes are one
 * literal quote, CRLF works, and a row that cannot be completed is dropped
 * rather than rendered half-parsed.
 */
export const MAX_CSV_ROWS = 500;

export type CsvPreview = {
  rows: string[][];
  /** True when the preview stopped early: row cap, transport cap, or a partial row. */
  truncated: boolean;
};

/**
 * @param transportTruncated the 512 KiB transport stopped mid-file, so the final
 *   row may be a fragment. It is dropped instead of shown as a real row.
 */
export function parseCsvPreview(text: string, separator: "," | "\t" = ",", transportTruncated = false): CsvPreview {
  // A UTF-8 BOM is invisible but would become part of the first cell (and break
  // any exact header comparison). Strip it before parsing, never inside cells.
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let endedInQuote = false;

  const pushCell = () => { row.push(cell); cell = ""; };
  const pushRow = () => {
    pushCell();
    // v1 skipped blank lines; keep that so a trailing newline is not a row.
    if (row.some((value) => value.length > 0)) {
      if (rows.length >= MAX_CSV_ROWS) return false;
      rows.push(row);
    }
    row = [];
    return true;
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell.length === 0) { quoted = true; continue; }
    if (ch === separator) { pushCell(); continue; }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      if (rows.length >= MAX_CSV_ROWS) {
        // Cap reached exactly at a row boundary: stop, the rest is not parsed.
        return { rows, truncated: true };
      }
      if (!pushRow()) return { rows, truncated: true };
      continue;
    }
    cell += ch;
  }
  endedInQuote = quoted;

  // A partial final row is only rendered when the file ended cleanly and the
  // transport did not cut it. An unterminated quote is always conservative drop.
  const hasPartial = cell.length > 0 || row.length > 0;
  if (endedInQuote) return { rows, truncated: true };
  if (transportTruncated) return { rows, truncated: true };
  if (hasPartial && rows.length < MAX_CSV_ROWS) {
    pushRow();
  } else if (hasPartial) {
    return { rows, truncated: true };
  }
  return { rows, truncated: rows.length >= MAX_CSV_ROWS };
}
