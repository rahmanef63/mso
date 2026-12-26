import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildProviderCards, categoryLabel, connectedProviderCards, filterProviderCards,
  groupProviderCards, INTEGRATION_CATEGORIES, OVERFLOW_CATEGORY_IDS, PRIMARY_CATEGORY_IDS,
} from "../src/lib/integrations/integrations-catalog.ts";
import {
  hasConnectionFor, scopeConnections, userFacets, userHue, userInitials,
} from "../src/lib/integrations/integrations-filters.ts";
import {
  credentialPointer, formatPointerCall, providerMcpShowcaseRows, setupPointer,
} from "../src/lib/integrations/integrations-mcp.ts";
import { knownProviderIds, markPath, providerBrand } from "../src/lib/integrations/provider-brand.ts";
import type { IntegrationConnectionSummary, IntegrationUserProfile } from "../src/lib/integrations/integrations-schema.ts";
import type { IntegrationCatalogProvider } from "../src/lib/integrations/integrations-workspace-api.ts";

const USERS: IntegrationUserProfile[] = [
  { id: "alice", label: "Alice", isDefault: true, connectionCount: 2 },
  { id: "bob", label: "Bob", isDefault: false, connectionCount: 1 },
];

function conn(over: Partial<IntegrationConnectionSummary>): IntegrationConnectionSummary {
  return {
    user: "alice", id: "production", label: "Production", provider: "github", source: "direct",
    authMethod: "pat", scope: "repo", isDefault: true, missing: [], state: "verified",
    verifiedAt: 1, lastCheckResult: null, lastCheckDetail: null, ...over,
  };
}

const CONNECTIONS: IntegrationConnectionSummary[] = [
  conn({}),
  conn({ user: "alice", id: "staging", label: "Staging", state: "incomplete", missing: ["token"] }),
  conn({ user: "bob", id: "work", label: "Work", provider: "stripe", isDefault: false }),
];

const PROVIDERS: IntegrationCatalogProvider[] = [
  {
    id: "github", title: "GitHub", description: "Repositories",
    sources: [{ id: "direct", label: "Direct", methods: [{ id: "pat", label: "Personal token", fields: [] }] }],
  } as unknown as IntegrationCatalogProvider,
  {
    id: "stripe", title: "Stripe", description: "Payments",
    sources: [{ id: "direct", label: "Direct", methods: [{ id: "key", label: "Secret key", fields: [] }] }],
  } as unknown as IntegrationCatalogProvider,
];

test("user facets count connections per credential owner and put the default first", () => {
  const facets = userFacets(USERS, CONNECTIONS);
  assert.deepEqual(facets.map((f) => f.id), ["alice", "bob"]);
  assert.equal(facets[0].connectionCount, 2);
  assert.equal(facets[1].connectionCount, 1);
  assert.equal(facets[0].isDefault, true);
  assert.equal(facets[0].label, "Alice");
});

test("user facets surface an owner that the profile list has not caught up with", () => {
  const facets = userFacets([{ id: "alice", label: "Alice", isDefault: true, connectionCount: 0 }], [
    conn({ user: "shared-ops" }),
  ]);
  assert.deepEqual(facets.map((f) => f.id).sort(), ["alice", "shared-ops"]);
  assert.equal(facets.find((f) => f.id === "shared-ops")?.connectionCount, 1);
});

test("scoping by user changes provider connection counts instead of hiding the cards", () => {
  const all = buildProviderCards(PROVIDERS, scopeConnections(CONNECTIONS, null));
  const bob = buildProviderCards(PROVIDERS, scopeConnections(CONNECTIONS, "bob"));
  assert.equal(all.find((c) => c.id === "github")?.connected, 2);
  assert.equal(bob.find((c) => c.id === "github")?.connected, 0);
  assert.equal(bob.find((c) => c.id === "stripe")?.connected, 1);
  assert.equal(bob.length, 2, "a provider without connections still renders");
});

test("hasConnectionFor respects the credential user", () => {
  assert.equal(hasConnectionFor(CONNECTIONS, "github", "alice"), true);
  assert.equal(hasConnectionFor(CONNECTIONS, "github", "bob"), false);
  assert.equal(hasConnectionFor(CONNECTIONS, "convex-cloud", null), false);
});

test("search matches provider, user, state and missing fields, and combines with the category tab", () => {
  const cards = buildProviderCards(PROVIDERS, CONNECTIONS);
  assert.deepEqual(filterProviderCards(cards, "all", "stripe").map((c) => c.id), ["stripe"]);
  assert.deepEqual(filterProviderCards(cards, "all", "token").map((c) => c.id), ["github"]);
  assert.deepEqual(filterProviderCards(cards, "all", "bob").map((c) => c.id), ["stripe"]);
  assert.deepEqual(filterProviderCards(cards, "payments", "stripe").map((c) => c.id), ["stripe"]);
  assert.deepEqual(filterProviderCards(cards, "code", "stripe"), []);
  assert.equal(filterProviderCards(cards, "all", "   ").length, cards.length);
});

test("credential pointer names the read call an agent should make for one connection", () => {
  const pointer = credentialPointer(conn({}));
  assert.equal(pointer.tool, "mso_integration");
  assert.deepEqual(pointer.args, { action: "query", view: "resolve", user: "alice", provider: "github", connection: "production" });
  assert.equal(pointer.call, 'mso_integration({ action: "query", view: "resolve", user: "alice", provider: "github", connection: "production" })');
  assert.match(pointer.note, /never returns secret values/i);
});

test("setup pointer names the owner-only form route and carries no secret", () => {
  const pointer = setupPointer(conn({ user: "bob", id: "work", provider: "stripe" }));
  assert.equal(pointer.tool, "mso_integration");
  assert.deepEqual(pointer.args, { action: "setup_open", user: "bob", provider: "stripe", connection: "work" });
  assert.doesNotMatch(JSON.stringify(pointer), /secret|token|password/i, "the pointer must not carry credential material");
});

test("pointer formatting is stable", () => {
  assert.equal(formatPointerCall("t", { a: "1", b: "2" }), 't({ a: "1", b: "2" })');
});

test("every catalog provider gets a brand mark and a drawable path", () => {
  const ids = [...new Set(knownProviderIds())];
  for (const id of ids) {
    const brand = providerBrand(id);
    assert.ok(brand.colour.match(/^#[0-9A-Fa-f]{6}$/), `${id} needs a hex colour`);
    assert.ok(brand.monogram.length >= 2, `${id} needs a monogram`);
    assert.ok(markPath(brand.mark).length > 4, `${id} needs a vector mark`);
  }
});

test("unknown providers still render a deterministic brand", () => {
  const first = providerBrand("some-new-provider", "Some New Provider");
  const second = providerBrand("some-new-provider", "Some New Provider");
  assert.deepEqual(first, second);
  assert.equal(first.monogram, "SN");
});

test("user initials and hue are stable and readable", () => {
  assert.equal(userInitials("alice"), "AL");
  assert.equal(userInitials("team ops"), "TO");
  assert.equal(userHue("alice"), userHue("alice"));
  assert.ok(userHue("alice") >= 0 && userHue("alice") < 360);
});

test("category tabs still cover every catalog category id", () => {
  assert.deepEqual(INTEGRATION_CATEGORIES.map((tab) => tab.id), ["all", "cloud", "messaging", "code", "payments", "ai", "custom", "other"]);
});

test("provider cards group in catalog order with connected cards first", () => {
  const cards = buildProviderCards(PROVIDERS, CONNECTIONS);
  const groups = groupProviderCards(cards);
  assert.deepEqual(groups.map((group) => group.id), ["code", "payments"]);
  assert.equal(groups.every((group) => group.total === group.cards.length), true);
  const placed = groups.flatMap((group) => group.cards.map((card) => card.id));
  assert.equal(placed.length, cards.length, "every card lands in exactly one group");
  assert.equal(new Set(placed).size, placed.length, "no card is placed twice");
  assert.equal(groupProviderCards([cards[0]]).length, 1, "empty groups are omitted");
  const cloud = buildProviderCards([
    { id: "cloudflare", title: "Cloudflare", description: "", sources: [] } as unknown as IntegrationCatalogProvider,
    { id: "vercel", title: "Vercel", description: "", sources: [] } as unknown as IntegrationCatalogProvider,
  ], [conn({ provider: "vercel", user: "bob" })]);
  const cloudGroup = groupProviderCards(cloud)[0];
  assert.equal(cloudGroup.id, "cloud");
  assert.deepEqual(cloudGroup.cards.map((card) => card.id), ["vercel", "cloudflare"]);
});

test("primary and overflow tabs partition the catalog categories", () => {
  const ids = INTEGRATION_CATEGORIES.map((tab) => tab.id);
  const primary = PRIMARY_CATEGORY_IDS.filter((id) => id !== "all");
  const combined = [...primary, ...OVERFLOW_CATEGORY_IDS];
  assert.deepEqual([...combined].sort(), ids.filter((id) => id !== "all").sort());
  assert.equal(new Set(combined).size, combined.length, "zero overlap");
  assert.equal(new Set([...PRIMARY_CATEGORY_IDS, ...OVERFLOW_CATEGORY_IDS]).size, ids.length);
  assert.ok(PRIMARY_CATEGORY_IDS.includes("all"));
  assert.ok(PRIMARY_CATEGORY_IDS.includes("code"));
});

test("connected cards are alphabetical and category labels stay verbatim", () => {
  const cards = buildProviderCards(PROVIDERS, CONNECTIONS);
  const withDisconnected = [...cards, { ...cards[0], id: "zeta", title: "Zeta", connected: 0 }];
  const connected = connectedProviderCards(withDisconnected);
  assert.deepEqual(connected.map((card) => card.title), ["GitHub", "Stripe"]);
  assert.equal(connected.every((card) => card.connected > 0), true, "disconnected cards are dropped");
  assert.equal(categoryLabel("code"), "Code and accounts");
});

test("MCP showcase rows stay real, non-secret and canonically named", () => {
  const live = providerMcpShowcaseRows("convex-cloud", "alice", [
    { user: "alice", provider: "convex-cloud", id: "production", label: "Production" },
  ]);
  assert.equal(live.length, 3);
  assert.match(live[0].call, /^mso_integration\(\{ action: "query", view: "resolve"/);
  assert.match(live[2].call, /view: "connections"/);
  assert.doesNotMatch(live[2].call, /connection:/);
  assert.match(live[1].call, /^mso_integration\(\{ action: "setup_open"/);
  const discovery = providerMcpShowcaseRows("convex-cloud", "alice", []);
  assert.equal(discovery.length, 2);
  assert.deepEqual(discovery.map((row) => row.key), ["convex:list", "convex:catalog"]);
  assert.match(discovery[1].call, /view: "catalog"/);
  for (const row of [...live, ...discovery]) {
    assert.doesNotMatch(row.call, /Bearer|sk_live|password/i, "rows carry no credential material");
  }
  assert.doesNotMatch(JSON.stringify([...live, ...discovery]), /convex-cloud/, "ids are canonicalised");
});

test("status filters, connection metadata and provider search share one owner-scoped result", () => {
  const cards = buildProviderCards(PROVIDERS, scopeConnections(CONNECTIONS, "alice"));
  assert.deepEqual(filterProviderCards(cards, "all", "connected").map(c => c.id), ["github"]);
  assert.deepEqual(filterProviderCards(cards, "all", "staging github", "review").map(c => c.id), ["github"]);
  assert.deepEqual(filterProviderCards(cards, "all", "work"), []);
  assert.deepEqual(filterProviderCards(cards, "all", "", "available").map(c => c.id), ["stripe"]);
  assert.deepEqual(filterProviderCards(cards, "all", "", "ready"), []);
  const ready = buildProviderCards(PROVIDERS, [conn({ state: "connected", lastCheckResult: "ok" })]);
  assert.deepEqual(filterProviderCards(ready, "code", "", "ready").map(c => c.id), ["github"]);
  const failed = buildProviderCards(PROVIDERS, [conn({ state: "connected", lastCheckResult: "invalid" })]);
  assert.deepEqual(filterProviderCards(failed, "all", "", "review").map(c => c.id), ["github"]);
});
