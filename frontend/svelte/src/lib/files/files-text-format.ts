/** A textarea only ever holds "\n", so the file's own line ending is remembered and written back. */
export type LineEnding = "\n" | "\r\n";
export type DecodedText = { text: string; eol: LineEnding; readOnly: string | null };

export const LOSSY_TEXT_MESSAGE =
  "Read only: this file is not plain UTF-8 text, so saving it here would damage it.";

export function decodeFileText(raw: string): DecodedText {
  const crlf = raw.match(/\r\n/g)?.length ?? 0;
  const lf = (raw.match(/\n/g)?.length ?? 0) - crlf;
  return {
    text: raw.replace(/\r\n?/g, "\n"),
    eol: crlf > lf ? "\r\n" : "\n",
    // The host decodes invalid bytes to U+FFFD. The original bytes are gone by the time they get here.
    readOnly: /[\u0000\uFFFD]/.test(raw) ? LOSSY_TEXT_MESSAGE : null,
  };
}

export function encodeFileText(text: string, eol: LineEnding | undefined): string {
  return eol === "\r\n" ? text.replace(/\r?\n/g, "\r\n") : text;
}
