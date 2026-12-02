/**
 * User scoping for the integrations console.
 *
 * Credential users are not device roles: one installation can hold several owners
 * (alice, bob, team-shared) and each provider connection belongs to exactly one of
 * them. The console filters by that owner so an operator never reads a connection
 * count that silently mixes accounts.
 */
import { canonicalProviderId, type IntegrationConnectionSummary, type IntegrationUserProfile } from "./integrations-api.ts";

export type IntegrationUserFacet = {
  id: string;
  label: string;
  connectionCount: number;
  isDefault: boolean;
};

/** Users with live connection counts, default first, then alphabetical. */
export function userFacets(
  users: IntegrationUserProfile[], connections: IntegrationConnectionSummary[],
): IntegrationUserFacet[] {
  const counted = new Map<string, number>();
  for (const row of connections) counted.set(row.user, (counted.get(row.user) ?? 0) + 1);

  const seen = new Set<string>();
  const facets: IntegrationUserFacet[] = [];
  for (const user of users) {
    if (seen.has(user.id)) continue;
    seen.add(user.id);
    facets.push({
      id: user.id,
      label: user.label || user.id,
      connectionCount: counted.get(user.id) ?? user.connectionCount,
      isDefault: user.isDefault,
    });
  }
  // A connection can name an owner the profile list has not caught up with yet.
  for (const [id, count] of counted) {
    if (seen.has(id)) continue;
    seen.add(id);
    facets.push({ id, label: id, connectionCount: count, isDefault: false });
  }
  return facets.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.id.localeCompare(b.id));
}

/** Connections belonging to one credential user, or all when the filter is null. */
export function scopeConnections(
  connections: IntegrationConnectionSummary[], user: string | null,
): IntegrationConnectionSummary[] {
  if (!user) return connections;
  return connections.filter((row) => row.user === user);
}

/** True when a provider has at least one connection for the scoped user. */
export function hasConnectionFor(
  connections: IntegrationConnectionSummary[], providerId: string, user: string | null,
): boolean {
  const id = canonicalProviderId(providerId);
  return scopeConnections(connections, user).some((row) => canonicalProviderId(row.provider) === id);
}

/** Two-letter avatar text for a credential user id. */
export function userInitials(user: string): string {
  const words = user.replace(/[^A-Za-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return (words[0] ?? user).slice(0, 2).toUpperCase();
}

/** Deterministic hue per user so avatars stay stable across renders. */
export function userHue(user: string): number {
  let out = 0;
  for (let i = 0; i < user.length; i += 1) out = (out * 33 + user.charCodeAt(i)) % 360;
  return out;
}
