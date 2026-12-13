import {
  categoryLabel,
  type IntegrationCategoryId,
  type IntegrationProviderCard,
} from "./integrations-catalog.ts";

/** Cards shown in the compact mobile showcase before "show all" is used. */
export const MOBILE_SHOWCASE_LIMIT = 8;

export type MobileFilterChip = {
  kind: "connected" | "category" | "all-apps";
  label: string;
  ariaLabel: string;
};

const SHORT_CATEGORY_LABELS: Record<IntegrationCategoryId, string> = {
  all: "All",
  cloud: "Cloud",
  messaging: "Messaging",
  code: "Code",
  payments: "Payments",
  ai: "AI",
  other: "Local",
};

export function buildMobileShowcaseCards(
  allCards: readonly IntegrationProviderCard[],
  limit = MOBILE_SHOWCASE_LIMIT,
): IntegrationProviderCard[] {
  return allCards.slice(0, Math.max(0, limit));
}

export function shortCategoryLabel(id: IntegrationCategoryId): string {
  return SHORT_CATEGORY_LABELS[id];
}

export function hasMobileActiveFilter(
  mode: "apps" | "connected",
  category: IntegrationCategoryId,
  appliedQuery: string,
  mobileListExpanded: boolean,
): boolean {
  return mode === "connected"
    || category !== "all"
    || appliedQuery.trim().length > 0
    || mobileListExpanded;
}

export function resolveMobileFilterChip(
  mode: "apps" | "connected",
  category: IntegrationCategoryId,
  mobileListExpanded: boolean,
): MobileFilterChip | null {
  if (category !== "all") {
    const label = shortCategoryLabel(category);
    return { kind: "category", label, ariaLabel: `Remove ${label} filter` };
  }
  if (mode === "connected") {
    return { kind: "connected", label: "Connected", ariaLabel: "Remove Connected filter" };
  }
  if (mobileListExpanded) {
    return { kind: "all-apps", label: "Apps", ariaLabel: "Remove Apps filter" };
  }
  return null;
}

export function resolveMobileFilterBarLabel(
  mode: "apps" | "connected",
  category: IntegrationCategoryId,
  appliedQuery: string,
  mobileListExpanded: boolean,
): string | null {
  if (!hasMobileActiveFilter(mode, category, appliedQuery, mobileListExpanded)) return null;
  const parts: string[] = [];
  if (mode === "connected") parts.push("Connected");
  if (category !== "all") parts.push(categoryLabel(category));
  if (parts.length === 0 && mobileListExpanded) parts.push("Apps");
  if (parts.length === 0 && appliedQuery.trim().length > 0) parts.push("Search results");
  return parts.join(" \u00b7 ");
}
