import type { JellykitOfficialCategoryId } from "./jellykit-types.ts";

export const JELLYKIT_ORIGIN = "https://jellykit.site";
export const JELLYKIT_ABOUT_URL = "https://jellykit.site/about/";
export const JELLYKIT_DEVELOPER_URL = "https://x.com/AbhinavXJ";
export const JELLYKIT_DEVELOPER_HANDLE = "@AbhinavXJ";
export const JELLYKIT_CREDIT_LABEL = "Jellykit by Abhinav Jha";

export const JELLYKIT_OFFICIAL_CATEGORY_IDS: readonly JellykitOfficialCategoryId[] = [
  "pdf", "images", "media", "developer", "data", "text",
  "design", "files", "utilities", "business", "career", "social", "security",
];

const OFFICIAL_CATEGORY_SET = new Set<string>(JELLYKIT_OFFICIAL_CATEGORY_IDS);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TOOL_PATH_RE = /^\/tools\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/;
const CATEGORY_PATH_RE = /^\/([a-z0-9-]+)\/$/;

export function isOfficialJellykitCategory(value: unknown): value is JellykitOfficialCategoryId {
  return typeof value === "string" && OFFICIAL_CATEGORY_SET.has(value);
}

export function isValidJellykitSlug(value: unknown): value is string {
  return typeof value === "string" && SLUG_RE.test(value);
}

export function buildJellykitCategoryUrl(categoryId: string): string | null {
  if (!isOfficialJellykitCategory(categoryId)) return null;
  return `${JELLYKIT_ORIGIN}/${categoryId}/`;
}

export function buildJellykitToolUrl(
  slug: string,
  registeredSlugs: ReadonlySet<string>,
): string | null {
  if (!isValidJellykitSlug(slug) || !registeredSlugs.has(slug)) return null;
  return `${JELLYKIT_ORIGIN}/tools/${slug}/`;
}

/**
 * Validates an external URL against the strict Jellykit allowlist.
 * Rejects arbitrary hosts, HTTP downgrades, credentials, queries, fragments,
 * path traversal, open redirects, and unregistered slugs or categories.
 */
export function validateJellykitExternalUrl(
  rawUrl: unknown,
  registeredSlugs: ReadonlySet<string>,
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes("\\") || trimmed.includes("..")) return null;
  if (trimmed === JELLYKIT_ABOUT_URL || trimmed === JELLYKIT_DEVELOPER_URL) return trimmed;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    parsed.origin !== JELLYKIT_ORIGIN
    || parsed.protocol !== "https:"
    || parsed.username
    || parsed.password
    || parsed.port
    || parsed.search
    || parsed.hash
  ) {
    return null;
  }
  if (parsed.pathname === "/about/") return JELLYKIT_ABOUT_URL;
  const toolMatch = TOOL_PATH_RE.exec(parsed.pathname);
  if (toolMatch) {
    return buildJellykitToolUrl(toolMatch[1], registeredSlugs);
  }
  const catMatch = CATEGORY_PATH_RE.exec(parsed.pathname);
  if (catMatch) {
    return buildJellykitCategoryUrl(catMatch[1]);
  }
  return null;
}
