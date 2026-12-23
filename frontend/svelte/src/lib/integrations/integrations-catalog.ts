import { canonicalProviderId, type IntegrationConnectionSummary } from "./integrations-api.ts";
import type { IntegrationCatalogProvider } from "./integrations-workspace-api.ts";

export type IntegrationCategoryId = "all" | "cloud" | "messaging" | "code" | "payments" | "ai" | "custom" | "other";

export type IntegrationCategory = { id: IntegrationCategoryId; label: string };

export const INTEGRATION_CATEGORIES: IntegrationCategory[] = [
  { id: "all", label: "All providers" },
  { id: "cloud", label: "Cloud and host" },
  { id: "messaging", label: "Messaging" },
  { id: "code", label: "Code and accounts" },
  { id: "payments", label: "Payments and mail" },
  { id: "ai", label: "AI and Google" },
  { id: "custom", label: "MCP and custom API" },
  { id: "other", label: "Local only" },
];

const CATEGORY_BY_PROVIDER: Record<string, IntegrationCategoryId> = {
  dokploy: "cloud", cloudflare: "cloud", vercel: "cloud", convex: "cloud", supabase: "cloud",
  mcp: "custom", "custom-api": "custom", "elevenlabs-mcp": "custom", "openai-mcp": "custom",
  telegram: "messaging", discord: "messaging",
  github: "code", linear: "code", clerk: "code", openai_app: "code",
  stripe: "payments", doku: "payments", hostinger: "payments", resend: "payments",
  composio: "ai", "openai-app": "ai", "google-oauth-app": "ai",
  "google-search-console": "ai", "google-analytics": "ai",
  "mso-password": "other",
};

export function categoryOf(providerId: string): IntegrationCategoryId {
  return CATEGORY_BY_PROVIDER[canonicalProviderId(providerId)] ?? "other";
}

/** Every provider id the console knows how to categorise. */
export function knownCategoryProviderIds(): string[] {
  return Object.keys(CATEGORY_BY_PROVIDER);
}

export type IntegrationProviderCard = {
  id: string; title: string; description: string; category: IntegrationCategoryId;
  connected: number; total: number; healthy: boolean; methods: number;
  sources: string[]; missing: string[]; users: string[];
  connectionLabels?: string[];
  connectionTerms?: string[];
};

export type ProviderStatus = "all" | "review" | "ready" | "available";

export function connectionReady(row: IntegrationConnectionSummary): boolean {
  if (row.missing.length || row.lastCheckResult === "invalid" || row.lastCheckResult === "unavailable") return false;
  return row.state === "verified" || row.state === "ACTIVE" || row.state === "connected";
}

export function buildProviderCards(
  providers: IntegrationCatalogProvider[], connections: IntegrationConnectionSummary[],
): IntegrationProviderCard[] {
  return providers.map((provider) => {
    const rows = connections.filter((row) => canonicalProviderId(row.provider) === provider.id);
    const healthy = rows.length > 0 && rows.every(connectionReady);
    return {
      id: provider.id,
      title: provider.title,
      description: provider.description,
      category: categoryOf(provider.id),
      connected: rows.length,
      connectionLabels: rows.map(row => row.label),
      connectionTerms: rows.flatMap(row => [row.id, row.label, row.state, row.authMethod]),
      total: rows.length,
      healthy,
      methods: provider.sources.reduce((count, source) => count + source.methods.length, 0),
      sources: provider.sources.map((source) => source.label),
      missing: [...new Set(rows.flatMap((row) => row.missing))].slice(0, 6),
      users: [...new Set(rows.map((row) => row.user))].sort((a, b) => a.localeCompare(b)),
    };
  }).sort((a, b) => Number(b.connected > 0) - Number(a.connected > 0) || a.title.localeCompare(b.title));
}

export function filterProviderCards(
  cards: IntegrationProviderCard[], category: IntegrationCategoryId, query: string, status: ProviderStatus = "all",
): IntegrationProviderCard[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return cards.filter((card) => {
    if (category !== "all" && card.category !== category) return false;
    const current = !card.connected ? "available" : card.healthy ? "ready" : "review";
    if (status !== "all" && status !== current) return false;
    if (!words.length) return true;
    const haystack = [
      card.id, card.title, card.description, categoryLabel(card.category), current,
      ...card.sources, ...card.missing, ...card.users, ...(card.connectionTerms ?? []),
    ].join(" ").toLowerCase();
    return words.every(word => {
      if (word === "connected") return card.connected > 0;
      if (word === "disconnected") return !card.connected;
      return haystack.includes(word);
    });
  });
}

export function connectionsFor(providerId: string, connections: IntegrationConnectionSummary[]): IntegrationConnectionSummary[] {
  const id = canonicalProviderId(providerId);
  return connections.filter((row) => canonicalProviderId(row.provider) === id);
}

export function providerTone(card: IntegrationProviderCard): "ok" | "warn" | "neutral" {
  if (card.connected === 0) return "neutral";
  return card.healthy ? "ok" : "warn";
}

export type IntegrationProviderGroup = {
  id: Exclude<IntegrationCategoryId, "all">;
  label: string;
  total: number;
  cards: IntegrationProviderCard[];
};

export const PRIMARY_CATEGORY_IDS: readonly IntegrationCategoryId[] = [
  "all",
  "cloud",
  "messaging",
  "code",
];

export const OVERFLOW_CATEGORY_IDS: readonly Exclude<IntegrationCategoryId, "all">[] = [
  "payments",
  "ai",
  "custom",
  "other",
];

export function categoryLabel(id: IntegrationCategoryId): string {
  return INTEGRATION_CATEGORIES.find((item) => item.id === id)?.label ?? id;
}

export function connectedProviderCards(cards: IntegrationProviderCard[]): IntegrationProviderCard[] {
  return cards
    .filter((card) => card.connected > 0)
    .sort((a, b) => a.title.localeCompare(b.title));
}

export function groupProviderCards(cards: IntegrationProviderCard[]): IntegrationProviderGroup[] {
  const byCategory = new Map<Exclude<IntegrationCategoryId, "all">, IntegrationProviderCard[]>();
  for (const card of cards) {
    const key: Exclude<IntegrationCategoryId, "all"> = card.category === "all" ? "other" : card.category;
    const bucket = byCategory.get(key);
    if (bucket) bucket.push(card);
    else byCategory.set(key, [card]);
  }
  const groups: IntegrationProviderGroup[] = [];
  for (const cat of INTEGRATION_CATEGORIES) {
    if (cat.id === "all") continue;
    const list = byCategory.get(cat.id);
    if (!list || list.length === 0) continue;
    const sorted = [...list].sort(
      (a, b) => Number(b.connected > 0) - Number(a.connected > 0) || a.title.localeCompare(b.title),
    );
    groups.push({ id: cat.id, label: cat.label, total: sorted.length, cards: sorted });
  }
  return groups;
}
