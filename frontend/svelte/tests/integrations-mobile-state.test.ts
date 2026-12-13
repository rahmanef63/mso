import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { IntegrationCategoryId, IntegrationProviderCard } from "../src/lib/integrations/integrations-catalog.ts";
import {
  MOBILE_SHOWCASE_LIMIT,
  buildMobileShowcaseCards,
  hasMobileActiveFilter,
  resolveMobileFilterBarLabel,
  resolveMobileFilterChip,
  shortCategoryLabel,
} from "../src/lib/integrations/integrations-mobile-state.ts";

function card(id: string): IntegrationProviderCard {
  return {
    id, title: id, description: "", category: "other", connected: 0, total: 0,
    healthy: false, methods: 0, sources: [], missing: [], users: [],
  };
}

const TWELVE = Array.from({ length: 12 }, (_, index) => card(`provider-${index}`));

describe("buildMobileShowcaseCards", () => {
  it("caps the showcase at the default limit", () => {
    assert.equal(MOBILE_SHOWCASE_LIMIT, 8);
    const cards = buildMobileShowcaseCards(TWELVE);
    assert.equal(cards.length, 8);
    assert.deepEqual(cards.map((entry) => entry.id), [
      "provider-0", "provider-1", "provider-2", "provider-3",
      "provider-4", "provider-5", "provider-6", "provider-7",
    ]);
  });

  it("honours a custom limit and keeps source order", () => {
    assert.deepEqual(buildMobileShowcaseCards(TWELVE, 3).map((entry) => entry.id), [
      "provider-0", "provider-1", "provider-2",
    ]);
    assert.equal(buildMobileShowcaseCards(TWELVE, 20).length, 12);
  });

  it("returns an empty list for empty input and for a negative limit", () => {
    assert.deepEqual(buildMobileShowcaseCards([]), []);
    assert.deepEqual(buildMobileShowcaseCards(TWELVE, -1), []);
    assert.deepEqual(buildMobileShowcaseCards(TWELVE, 0), []);
  });

  it("does not mutate the caller's array", () => {
    const cards = buildMobileShowcaseCards(TWELVE, 2);
    cards.pop();
    assert.equal(TWELVE.length, 12);
  });
});

describe("shortCategoryLabel", () => {
  it("maps every category id to a short label", () => {
    assert.deepEqual(
      (["all", "cloud", "messaging", "code", "payments", "ai", "other"] as IntegrationCategoryId[])
        .map((id) => shortCategoryLabel(id)),
      ["All", "Cloud", "Messaging", "Code", "Payments", "AI", "Local"],
    );
  });

  it("keeps the code chip short so mobile buttons stay unambiguous", () => {
    const label = shortCategoryLabel("code");
    assert.equal(label, "Code");
    assert.equal(label.includes("Code and accounts"), false);
  });
});

describe("hasMobileActiveFilter", () => {
  it("treats the default overview as inactive", () => {
    assert.equal(hasMobileActiveFilter("apps", "all", "", false), false);
    assert.equal(hasMobileActiveFilter("apps", "all", "   ", false), false);
  });

  it("activates on connected mode, a category, a query or an expanded list", () => {
    assert.equal(hasMobileActiveFilter("connected", "all", "", false), true);
    assert.equal(hasMobileActiveFilter("apps", "cloud", "", false), true);
    assert.equal(hasMobileActiveFilter("apps", "all", "stripe", false), true);
    assert.equal(hasMobileActiveFilter("apps", "all", "", true), true);
  });
});

describe("resolveMobileFilterChip", () => {
  it("prefers the category chip over connected and all-apps", () => {
    assert.deepEqual(resolveMobileFilterChip("connected", "code", true), {
      kind: "category", label: "Code", ariaLabel: "Remove Code filter",
    });
  });

  it("falls back to connected, then all-apps, then nothing", () => {
    assert.deepEqual(resolveMobileFilterChip("connected", "all", true), {
      kind: "connected", label: "Connected", ariaLabel: "Remove Connected filter",
    });
    assert.deepEqual(resolveMobileFilterChip("apps", "all", true), {
      kind: "all-apps", label: "Apps", ariaLabel: "Remove Apps filter",
    });
    assert.equal(resolveMobileFilterChip("apps", "all", false), null);
  });
});

describe("resolveMobileFilterBarLabel", () => {
  it("stays hidden in the default overview", () => {
    assert.equal(resolveMobileFilterBarLabel("apps", "all", "", false), null);
    assert.equal(resolveMobileFilterBarLabel("apps", "all", "   ", false), null);
  });

  it("describes a single active filter", () => {
    assert.equal(resolveMobileFilterBarLabel("apps", "all", "", true), "Apps");
    assert.equal(resolveMobileFilterBarLabel("connected", "all", "", false), "Connected");
    assert.equal(resolveMobileFilterBarLabel("apps", "code", "", false), "Code and accounts");
    assert.equal(resolveMobileFilterBarLabel("apps", "all", "stripe", false), "Search results");
  });

  it("joins several filters with a middle dot and never an em dash", () => {
    const label = resolveMobileFilterBarLabel("connected", "code", "", false);
    assert.equal(label, "Connected \u00b7 Code and accounts");
    assert.equal(label?.includes("\u2014"), false);
    assert.equal(label?.includes("\u00b7"), true);
  });
});
