import rawSnapshot from "./jellykit-catalog.json" with { type: "json" };
import type {
  JellykitCatalogSnapshot,
  JellykitOfficialCategoryId,
  JellykitResolvedTool,
  JellykitViewId,
  JellykitViewMeta,
} from "./jellykit-types.ts";
import {
  buildJellykitCategoryUrl,
  buildJellykitToolUrl,
  isOfficialJellykitCategory,
  isValidJellykitSlug,
  JELLYKIT_ABOUT_URL,
  JELLYKIT_CREDIT_LABEL,
  JELLYKIT_DEVELOPER_HANDLE,
  JELLYKIT_DEVELOPER_URL,
  JELLYKIT_ORIGIN,
} from "./jellykit-urls.ts";

const VIEW_DEFINITIONS: Readonly<Record<JellykitViewId, {
  title: string;
  shortLabel: string;
  officialCategoryId: JellykitOfficialCategoryId;
  appId: string;
  priority: boolean;
}>> = {
  pdf: { title: "PDF Tools", shortLabel: "PDF", officialCategoryId: "pdf", appId: "jellykit-pdf", priority: true },
  images: { title: "Image Tools", shortLabel: "Images", officialCategoryId: "images", appId: "jellykit-images", priority: true },
  video: { title: "Video Tools", shortLabel: "Video", officialCategoryId: "media", appId: "jellykit-video", priority: true },
  audio: { title: "Audio Tools", shortLabel: "Audio", officialCategoryId: "media", appId: "jellykit-audio", priority: true },
  developer: { title: "Developer Tools", shortLabel: "Developer", officialCategoryId: "developer", appId: "jellykit-developer", priority: true },
  media: { title: "Media Tools", shortLabel: "Media", officialCategoryId: "media", appId: "jellykit", priority: false },
  data: { title: "Data Tools", shortLabel: "Data", officialCategoryId: "data", appId: "jellykit", priority: false },
  text: { title: "Text Tools", shortLabel: "Text", officialCategoryId: "text", appId: "jellykit", priority: false },
  design: { title: "Design Tools", shortLabel: "Design", officialCategoryId: "design", appId: "jellykit", priority: false },
  files: { title: "File Tools", shortLabel: "Files", officialCategoryId: "files", appId: "jellykit", priority: false },
  utilities: { title: "Utility Tools", shortLabel: "Utilities", officialCategoryId: "utilities", appId: "jellykit", priority: false },
  business: { title: "Business Tools", shortLabel: "Business", officialCategoryId: "business", appId: "jellykit", priority: false },
  career: { title: "Career Tools", shortLabel: "Career", officialCategoryId: "career", appId: "jellykit", priority: false },
  social: { title: "Social Tools", shortLabel: "Social", officialCategoryId: "social", appId: "jellykit", priority: false },
  security: { title: "Security Tools", shortLabel: "Security", officialCategoryId: "security", appId: "jellykit", priority: false },
};

export const JELLYKIT_PRIORITY_VIEWS: readonly JellykitViewId[] = [
  "pdf", "images", "video", "audio", "developer",
];

export const JELLYKIT_ALL_VIEW_IDS: readonly JellykitViewId[] = [
  "pdf", "images", "video", "audio", "developer",
  "media", "data", "text", "design", "files",
  "utilities", "business", "career", "social", "security",
];

const snapshot = rawSnapshot as JellykitCatalogSnapshot;

const REGISTERED_SLUGS = new Set<string>();
const TOOL_BY_SLUG = new Map<string, JellykitResolvedTool>();

for (const entry of snapshot.tools) {
  if (!isValidJellykitSlug(entry.slug)) continue;
  const label = entry.label.replace(/\u2014/g, "-").trim();
  if (!label) continue;
  const categories = entry.categories.filter(isOfficialJellykitCategory);
  if (categories.length === 0) continue;
  REGISTERED_SLUGS.add(entry.slug);
  const url = `${JELLYKIT_ORIGIN}/tools/${entry.slug}/`;
  TOOL_BY_SLUG.set(entry.slug, {
    slug: entry.slug,
    label,
    url,
    categories,
    crossCategory: categories.length > 1,
  });
}

const SLUGS_BY_OFFICIAL_CATEGORY = new Map<JellykitOfficialCategoryId, readonly string[]>();
for (const cat of snapshot.categories) {
  if (!isOfficialJellykitCategory(cat.id)) continue;
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const slug of cat.toolSlugs) {
    if (!REGISTERED_SLUGS.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    deduped.push(slug);
  }
  SLUGS_BY_OFFICIAL_CATEGORY.set(cat.id, deduped);
}

const MEDIA_SET = new Set(SLUGS_BY_OFFICIAL_CATEGORY.get("media") ?? []);

function filterMediaSubset(raw: readonly string[]): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const slug of raw) {
    if (!MEDIA_SET.has(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

const VIDEO_SLUGS = filterMediaSubset(snapshot.mediaSubsets.video);
const AUDIO_SLUGS = filterMediaSubset(snapshot.mediaSubsets.audio);

export function isJellykitViewId(value: unknown): value is JellykitViewId {
  return typeof value === "string" && Object.hasOwn(VIEW_DEFINITIONS, value);
}

export function registeredJellykitSlugs(): ReadonlySet<string> {
  return REGISTERED_SLUGS;
}

export function jellykitCatalogMetadata() {
  let categoryMemberships = 0;
  for (const slugs of SLUGS_BY_OFFICIAL_CATEGORY.values()) categoryMemberships += slugs.length;
  return {
    schemaVersion: snapshot.schemaVersion,
    catalogVersion: snapshot.catalogVersion,
    generatedAt: snapshot.generatedAt,
    sourceOrigin: JELLYKIT_ORIGIN,
    officialCategoryCount: SLUGS_BY_OFFICIAL_CATEGORY.size,
    uniqueToolCount: TOOL_BY_SLUG.size,
    categoryMemberships,
    attribution: {
      label: JELLYKIT_CREDIT_LABEL,
      aboutUrl: JELLYKIT_ABOUT_URL,
      developerHandle: JELLYKIT_DEVELOPER_HANDLE,
      developerUrl: JELLYKIT_DEVELOPER_URL,
    },
  };
}

export function jellykitToolsForView(viewId: JellykitViewId): readonly JellykitResolvedTool[] {
  const slugs = viewId === "video"
    ? VIDEO_SLUGS
    : viewId === "audio"
      ? AUDIO_SLUGS
      : (SLUGS_BY_OFFICIAL_CATEGORY.get(viewId) ?? []);
  const items: JellykitResolvedTool[] = [];
  for (const slug of slugs) {
    const tool = TOOL_BY_SLUG.get(slug);
    if (tool) items.push(tool);
  }
  return items;
}

export function jellykitViewMeta(viewId: JellykitViewId): JellykitViewMeta {
  const def = VIEW_DEFINITIONS[viewId];
  const officialPath = `/${def.officialCategoryId}/`;
  const officialUrl = buildJellykitCategoryUrl(def.officialCategoryId) ?? `${JELLYKIT_ORIGIN}/`;
  return {
    id: viewId,
    title: def.title,
    shortLabel: def.shortLabel,
    officialCategoryId: def.officialCategoryId,
    officialPath,
    officialUrl,
    appId: def.appId,
    isMediaSubset: viewId === "video" || viewId === "audio",
    priority: def.priority,
    count: jellykitToolsForView(viewId).length,
  };
}

export function listJellykitViews(): readonly JellykitViewMeta[] {
  return JELLYKIT_ALL_VIEW_IDS.map((id) => jellykitViewMeta(id));
}

export function filterJellykitTools(
  tools: readonly JellykitResolvedTool[],
  query: string,
): readonly JellykitResolvedTool[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return tools;
  return tools.filter(
    (tool) => tool.label.toLowerCase().includes(needle) || tool.slug.includes(needle),
  );
}

export function resolveJellykitToolUrl(slug: string): string | null {
  return buildJellykitToolUrl(slug, REGISTERED_SLUGS);
}
