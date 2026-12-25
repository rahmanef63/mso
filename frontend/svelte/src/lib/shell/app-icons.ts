import type { ChromeProfile } from "./chrome-profile.ts";
import { appGlyphMarkup } from "./app-icon-glyphs.ts";
export { appGlyphMarkup };
import { WINDOWS_MARK_SCALE } from "./app-icon-windows-scale.ts";

export type AppIconVisual = {
  readonly image: string | null;
  readonly monogram: string;
  readonly gradient: string;
  /** Official brand tile to paint behind the mark, when the app has one. */
  readonly brandBg?: string;
  /** How large the mark sits inside that tile; defaults to filling it. */
  readonly brandScale?: string;
  /** Scale for OS art whose transparent margin would otherwise shrink the visible glyph. */
  readonly markScale?: string;
};

type IconStyle = {
  readonly monogram: string;
  readonly colors: readonly [string, string];
};

/** Official artwork for the apps that ship one, instead of a generated squircle.
 *  The files are already in `public/brand/official/`; a few need a tinted tile and a
 *  scaled mark because the source is a transparent logo, not a square icon.
 *
 *  These are EMBEDDED products and integrations: the mark a user recognises from that
 *  product's own site. It is the same file on every platform on purpose. That is the
 *  opposite rule from the OS shell apps below, whose icons follow the host theme. */
const BRAND_ICON: Record<string, { readonly src: string; readonly bg?: string; readonly scale?: string }> = {
  camoufox: { src: "/brand/official/camoufox.webp" },
  n8n: { src: "/brand/official/n8n.webp" },
  t3: { src: "/brand/official/t3.webp" },
  "9router": { src: "/brand/official/9router.webp" },
  infra: { src: "/brand/official/dokploy.webp", bg: "#111827", scale: "70%" },
  apps: { src: "/brand/official/openclaw.webp", bg: "#f5fbff", scale: "84%" },
  "agent-group": { src: "/brand/official/hermes.webp", bg: "#111827", scale: "76%" },
  integrations: { src: "/brand/official/composio.webp", bg: "#111827", scale: "76%" },
};

const ICON_FILE: Record<string, string> = {
  assistant: "assistant.webp",
  files: "files.webp",
  editor: "code.webp",
  docs: "docs.webp",
  media: "viewer.webp",
  "image-editor": "studio.webp",
  "reel-editor": "reel.webp",
  "create-app": "create.webp",
  processes: "monitor.webp",
  settings: "settings.webp",
  store: "store.webp",
  terminal: "terminal.webp",
  channels: "links.webp",
  "agent-vault": "claude.webp",
};

const ICON_STYLE: Record<string, IconStyle> = {
  assistant: { monogram: "AI", colors: ["#2563eb", "#7c3aed"] },
  files: { monogram: "FS", colors: ["#0ea5e9", "#2563eb"] },
  editor: { monogram: "ED", colors: ["#1d4ed8", "#0f172a"] },
  docs: { monogram: "DC", colors: ["#0284c7", "#0369a1"] },
  workflows: { monogram: "WF", colors: ["#7c3aed", "#4f46e5"] },
  explorer: { monogram: "RE", colors: ["#0284c7", "#1d4ed8"] },
  "task-scheduler": { monogram: "TS", colors: ["#7c3aed", "#4f46e5"] },
  "task-manager": { monogram: "TM", colors: ["#047857", "#0f766e"] },
  n8n: { monogram: "N8", colors: ["#ea580c", "#dc2626"] },
  t3: { monogram: "T3", colors: ["#334155", "#0f172a"] },
  organization: { monogram: "OR", colors: ["#0d9488", "#0284c7"] },
  extensions: { monogram: "EX", colors: ["#6366f1", "#8b5cf6"] },
  media: { monogram: "MV", colors: ["#ec4899", "#8b5cf6"] },
  pickers: { monogram: "PK", colors: ["#c46204", "#ba4112"] },
  "image-editor": { monogram: "IE", colors: ["#db2777", "#7c3aed"] },
  "media-studio": { monogram: "MS", colors: ["#e11d48", "#9333ea"] },
  "reel-editor": { monogram: "RE", colors: ["#f97316", "#db2777"] },
  camoufox: { monogram: "CF", colors: ["#ea580c", "#b45309"] },
  "bot-desktops": { monogram: "BD", colors: ["#334155", "#0f172a"] },
  processes: { monogram: "PR", colors: ["#059669", "#0d9488"] },
  services: { monogram: "SV", colors: ["#16a34a", "#047857"] },
  packages: { monogram: "PG", colors: ["#c26b05", "#92400e"] },
  apps: { monogram: "AP", colors: ["#2563eb", "#0891b2"] },
  settings: { monogram: "ST", colors: ["#475569", "#334155"] },
  "shell-settings": { monogram: "SH", colors: ["#64748b", "#1e293b"] },
  clipboard: { monogram: "CB", colors: ["#0284c7", "#0f766e"] },
  inspector: { monogram: "IN", colors: ["#0891b2", "#1d4ed8"] },
  "agent-vault": { monogram: "AV", colors: ["#4f46e5", "#1e1b4b"] },
  "agent-group": { monogram: "AG", colors: ["#6d28d9", "#1d4ed8"] },
  "create-app": { monogram: "CA", colors: ["#10b981", "#2563eb"] },
  memory: { monogram: "MG", colors: ["#8b5cf6", "#ec4899"] },
  store: { monogram: "AS", colors: ["#2563eb", "#0284c7"] },
  infra: { monogram: "IF", colors: ["#0f766e", "#155e75"] },
  integrations: { monogram: "IG", colors: ["#0284c7", "#4f46e5"] },
  channels: { monogram: "CH", colors: ["#2563eb", "#0d9488"] },
  terminal: { monogram: ">_", colors: ["#1e293b", "#09090b"] },
  devices: { monogram: "DV", colors: ["#3b82f6", "#1e40af"] },
  jellykit: { monogram: "JK", colors: ["#7c3aed", "#2563eb"] },
  "jellykit-pdf": { monogram: "PD", colors: ["#dc2626", "#991b1b"] },
  "jellykit-images": { monogram: "IM", colors: ["#0891b2", "#2563eb"] },
  "jellykit-video": { monogram: "VD", colors: ["#9333ea", "#6d28d9"] },
  "jellykit-audio": { monogram: "AU", colors: ["#059669", "#0f766e"] },
  "jellykit-developer": { monogram: "DV", colors: ["#334155", "#1d4ed8"] },
};

const DATA_URI_CACHE = new Map<string, string>();

export function appGradient(app: string): string {
  const style = Object.hasOwn(ICON_STYLE, app) && ICON_STYLE[app];
  const [from, to] = style ? style.colors : (["#1f6df0", "#1e40af"] as const);
  return `linear-gradient(135deg, ${from}, ${to})`;
}

/** Inline SVG squircle so apps without a .webp asset never fall back to a monogram box. */
export function squircleIconDataUri(app: string): string {
  const cached = DATA_URI_CACHE.get(app);
  if (cached) return cached;
  const [from, to] = ICON_STYLE[app]?.colors ?? ["#1f6df0", "#1e40af"];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    + '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
    + `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>`
    + "</linearGradient></defs>"
    + '<rect width="64" height="64" rx="15" fill="url(#g)"/>'
    + '<g transform="translate(8 8) scale(2)" style="color:#ffffff" fill="none" stroke="currentColor" '
    + 'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
    + appGlyphMarkup(app)
    + "</g></svg>";
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  DATA_URI_CACHE.set(app, uri);
  return uri;
}

export function resolveAppIcon(app: string, chrome: ChromeProfile): AppIconVisual {
  const file = Object.hasOwn(ICON_FILE, app) && ICON_FILE[app];
  const style = Object.hasOwn(ICON_STYLE, app) ? ICON_STYLE[app] : { monogram: app.slice(0, 2).toUpperCase() };
  const gradient = appGradient(app);
  // Brand artwork wins over a generated squircle and over the per-platform icon set:
  // it is the real mark, and it does not vary by platform.
  const brand = Object.hasOwn(BRAND_ICON, app) && BRAND_ICON[app];
  if (brand) {
    return {
      image: brand.src,
      monogram: style.monogram,
      gradient,
      ...(brand.bg ? { brandBg: brand.bg } : {}),
      ...(brand.scale ? { brandScale: brand.scale } : {}),
    };
  }
  if (!file) return { image: squircleIconDataUri(app), monogram: style.monogram, gradient };
  const dir = chrome === "windows" ? "windows" : "macos";
  // Inset desktop artwork needs a little more coverage inside a phone's mask.
  // Brand marks above use their own clear space on every platform.
  const markScale = chrome === "ios" ? "1.1" : dir === "windows" ? WINDOWS_MARK_SCALE[file] : undefined;
  return { image: `/app-icons/${dir}/${file}`, monogram: style.monogram, gradient, ...(markScale ? { markScale } : {}) };
}
