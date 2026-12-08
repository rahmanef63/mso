/** Windows OS artwork is drawn with a much wider transparent margin than the macOS set
 *  (measured alpha bbox 55-76% of the file vs 96-97%). Scaling by 95 / bbox% makes the
 *  visible glyph fill about 95% of the 48px art. Keyed by file name because several app
 *  ids share one asset, and the macOS set is left untouched. */
export const WINDOWS_MARK_SCALE: Record<string, string> = {
  "assistant.webp": "1.45",
  "claude.webp": "1.59",
  "code.webp": "1.5",
  "create.webp": "1.42",
  "docs.webp": "1.54",
  "files.webp": "1.27",
  "links.webp": "1.73",
  "monitor.webp": "1.26",
  "reel.webp": "1.38",
  "settings.webp": "1.52",
  "store.webp": "1.5",
  "studio.webp": "1.39",
  "terminal.webp": "1.27",
  "viewer.webp": "1.38",
};
