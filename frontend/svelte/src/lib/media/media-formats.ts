/**
 * What the viewer can render from raw bytes. Kept in step with the passive MIME
 * table in `lib/host/fs.ts`: an extension the server serves with a real type must
 * not be classified as unsupported here, or the viewer refuses a file it could
 * show. Formats a given browser cannot decode (heic, tiff, wmv) still classify
 * honestly, and the stage falls back to the download card.
 */
export type MediaKind =
  | "image"
  | "audio"
  | "video"
  | "pdf"
  | "markdown"
  | "csv"
  | "html"
  | "text"
  | "unsupported";

/**
 * One table for every consumer: classify, preview paging, upload validation and
 * the editor's image gate all read from here (v1 kept the same single source in
 * `media-viewer/lib/kinds.ts`).
 */
const KIND_EXT = {
  image: ["png", "jpg", "jpeg", "jfif", "gif", "webp", "avif", "bmp", "ico", "svg", "tif", "tiff", "heic", "heif"],
  video: ["mp4", "m4v", "mov", "webm", "ogv", "mkv", "avi", "wmv", "mpg", "mpeg", "3gp"],
  audio: ["mp3", "wav", "m4a", "aac", "flac", "ogg", "oga", "opus", "aiff", "aif", "wma"],
  pdf: ["pdf"],
  markdown: ["md", "markdown", "mdx"],
  csv: ["csv", "tsv"],
  html: ["html", "htm", "xhtml"],
  text: [
    "txt", "log", "json", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "properties",
    "js", "mjs", "cjs", "jsx", "ts", "tsx", "svelte", "css", "scss", "sass", "less",
    "py", "rb", "php", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs", "sql",
    "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd",
    "srt", "vtt", "patch", "diff", "lock", "gitignore", "gitattributes", "editorconfig",
    "dockerfile", "makefile", "plist",
  ],
} as const satisfies Record<Exclude<MediaKind, "unsupported">, readonly string[]>;

const EXT_KIND: ReadonlyMap<string, MediaKind> = new Map(
  Object.entries(KIND_EXT).flatMap(([kind, exts]) => exts.map((ext) => [ext, kind as MediaKind] as const)),
);

/** Extension-less names that are text on every developer machine. */
const BARE_TEXT_NAMES = new Set([
  "makefile", "dockerfile", "license", "licence", "readme", "changelog", "authors",
  "notice", "procfile", "caddyfile", "vagrantfile", "gemfile", "rakefile",
]);

/** Kinds the stage renders as text rather than framing or streaming. */
export function isTextualKind(kind: MediaKind): boolean {
  return kind === "markdown" || kind === "csv" || kind === "html" || kind === "text";
}

export function mediaExtensions(kind: Exclude<MediaKind, "unsupported">): readonly string[] {
  return KIND_EXT[kind];
}

function classifyName(name: string): MediaKind {
  const base = name.split(/[\\/]/).pop() ?? "";
  if (!base.includes(".")) return BARE_TEXT_NAMES.has(base.toLowerCase()) ? "text" : "unsupported";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "unsupported";
  return EXT_KIND.get(base.slice(dot + 1).toLowerCase()) ?? "unsupported";
}

/** "#" and "?" are legal in host file names, so they only count as a URL suffix when the full name has no known type. */
export function classifyMediaKind(path: string): MediaKind {
  const full = path.trim();
  const kind = classifyName(full);
  return kind === "unsupported" ? classifyName(full.split(/[?#]/, 1)[0] ?? "") : kind;
}
