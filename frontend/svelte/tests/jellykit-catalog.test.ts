import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildJellykitCategoryUrl,
  buildJellykitToolUrl,
  filterJellykitTools,
  fixedViewForApp,
  jellykitCatalogMetadata,
  jellykitToolsForView,
  jellykitViewMeta,
  JELLYKIT_ABOUT_URL,
  JELLYKIT_CREDIT_LABEL,
  JELLYKIT_DEVELOPER_HANDLE,
  JELLYKIT_DEVELOPER_URL,
  JELLYKIT_OFFICIAL_CATEGORY_IDS,
  listJellykitViews,
  nextKeyboardIndex,
  parseInitialJellykitView,
  readJellykitWinState,
  registeredJellykitSlugs,
  resolveJellykitToolUrl,
  validateJellykitExternalUrl,
  writeJellykitWinState,
} from "../src/lib/jellykit/index.ts";
import { clearAllWinState, clearWinState } from "../src/lib/shell/window-feature-state.ts";
import {
  APP_SLUGS,
  buildShellCommands,
  DOCK_APPS,
  PINNED_DOCK_APPS,
} from "../src/lib/shell/shell-registry.ts";

test("catalog covers all 13 official categories with verified counts and zero em dashes", () => {
  const meta = jellykitCatalogMetadata();
  assert.equal(meta.officialCategoryCount, 13);
  assert.equal(meta.uniqueToolCount, registeredJellykitSlugs().size);
  assert.ok(meta.uniqueToolCount > 500, `expected >500 unique slugs, got ${meta.uniqueToolCount}`);
  assert.ok(meta.categoryMemberships > meta.uniqueToolCount, "expected cross-category memberships");
  assert.equal(meta.attribution.label, JELLYKIT_CREDIT_LABEL);
  assert.equal(meta.attribution.aboutUrl, JELLYKIT_ABOUT_URL);
  assert.equal(meta.attribution.developerHandle, JELLYKIT_DEVELOPER_HANDLE);
  assert.equal(meta.attribution.developerUrl, JELLYKIT_DEVELOPER_URL);

  for (const catId of JELLYKIT_OFFICIAL_CATEGORY_IDS) {
    const view = jellykitViewMeta(catId);
    assert.equal(view.officialUrl, `https://jellykit.site/${catId}/`);
    assert.ok(!view.title.includes("\u2014"), `em dash in category title: ${view.title}`);
    const tools = jellykitToolsForView(catId);
    assert.equal(tools.length, view.count);
    const seen = new Set<string>();
    for (const tool of tools) {
      assert.ok(!seen.has(tool.slug), `duplicate slug ${tool.slug} in ${catId}`);
      seen.add(tool.slug);
      assert.equal(tool.url, `https://jellykit.site/tools/${tool.slug}/`);
      assert.ok(!tool.label.includes("\u2014"), `em dash in tool label: ${tool.label}`);
    }
  }
  assert.equal(jellykitToolsForView("career").length, 0);
  assert.ok(jellykitToolsForView("pdf").some((t) => t.slug === "pdf-merge"));
  assert.ok(jellykitToolsForView("images").some((t) => t.slug === "image-compress"));
  assert.ok(jellykitToolsForView("developer").some((t) => t.slug === "json-formatter"));
});

test("video and audio views filter /media/ without fictitious category URLs", () => {
  const mediaSlugs = new Set(jellykitToolsForView("media").map((t) => t.slug));
  const videoMeta = jellykitViewMeta("video");
  const audioMeta = jellykitViewMeta("audio");

  assert.equal(videoMeta.officialCategoryId, "media");
  assert.equal(audioMeta.officialCategoryId, "media");
  assert.equal(videoMeta.officialUrl, "https://jellykit.site/media/");
  assert.equal(audioMeta.officialUrl, "https://jellykit.site/media/");
  assert.equal(videoMeta.isMediaSubset, true);
  assert.equal(audioMeta.isMediaSubset, true);

  const videoTools = jellykitToolsForView("video");
  const audioTools = jellykitToolsForView("audio");
  assert.ok(videoTools.length > 0 && audioTools.length > 0);
  assert.ok(videoTools.some((t) => t.slug === "video-trim"));
  assert.ok(!videoTools.some((t) => t.slug === "audio-trimmer"));
  assert.ok(audioTools.some((t) => t.slug === "audio-trimmer"));
  assert.ok(!audioTools.some((t) => t.slug === "video-trim"));
  for (const t of [...videoTools, ...audioTools]) {
    assert.ok(mediaSlugs.has(t.slug), `${t.slug} must originate from /media/`);
  }
});

test("strict URL allowlist rejects arbitrary origins, traversal, queries, and unknown slugs", () => {
  const slugs = registeredJellykitSlugs();
  assert.equal(buildJellykitToolUrl("pdf-merge", slugs), "https://jellykit.site/tools/pdf-merge/");
  assert.equal(resolveJellykitToolUrl("json-formatter"), "https://jellykit.site/tools/json-formatter/");
  assert.equal(buildJellykitCategoryUrl("developer"), "https://jellykit.site/developer/");
  assert.equal(buildJellykitCategoryUrl("video"), null);
  assert.equal(buildJellykitCategoryUrl("dev"), null);
  assert.equal(buildJellykitCategoryUrl("embed"), null);

  assert.equal(validateJellykitExternalUrl("https://jellykit.site/tools/pdf-merge/", slugs), "https://jellykit.site/tools/pdf-merge/");
  assert.equal(validateJellykitExternalUrl("https://jellykit.site/pdf/", slugs), "https://jellykit.site/pdf/");
  assert.equal(validateJellykitExternalUrl(JELLYKIT_ABOUT_URL, slugs), JELLYKIT_ABOUT_URL);
  assert.equal(validateJellykitExternalUrl(JELLYKIT_DEVELOPER_URL, slugs), JELLYKIT_DEVELOPER_URL);

  const rejected = [
    "http://jellykit.site/tools/pdf-merge/",
    "https://evil.example/tools/pdf-merge/",
    "https://jellykit.site.evil.example/tools/pdf-merge/",
    "https://jellykit.site/tools/not-a-real-slug/",
    "https://jellykit.site/tools/pdf-merge/?redirect=https://evil.example",
    "https://jellykit.site/tools/pdf-merge/#inject",
    "https://jellykit.site/tools/../admin/",
    "https://jellykit.site/video/",
    "https://jellykit.site/dev/",
    "javascript:alert(1)",
    "data:text/html,<h1>x</h1>",
    "https://user:pass@jellykit.site/tools/pdf-merge/",
    "https://jellykit.site:8443/tools/pdf-merge/",
  ];
  for (const bad of rejected) {
    assert.equal(validateJellykitExternalUrl(bad, slugs), null, `must reject: ${bad}`);
  }
});

test("search filtering, keyboard indexing, and per-window state stay isolated", () => {
  clearAllWinState();
  const pdfTools = jellykitToolsForView("pdf");
  const filtered = filterJellykitTools(pdfTools, "merge");
  assert.ok(filtered.length >= 1);
  assert.ok(filtered.some((t) => t.slug === "pdf-merge"));
  assert.equal(filterJellykitTools(pdfTools, "nonexistent-xyz-999").length, 0);

  assert.equal(nextKeyboardIndex(-1, 5, "ArrowDown"), 0);
  assert.equal(nextKeyboardIndex(0, 5, "ArrowDown"), 1);
  assert.equal(nextKeyboardIndex(0, 5, "ArrowUp"), 4);
  assert.equal(nextKeyboardIndex(2, 5, "Home"), 0);
  assert.equal(nextKeyboardIndex(2, 5, "End"), 4);
  assert.equal(nextKeyboardIndex(0, 0, "ArrowDown"), null);

  assert.equal(fixedViewForApp("jellykit-pdf"), "pdf");
  assert.equal(fixedViewForApp("jellykit"), null);
  assert.equal(parseInitialJellykitView("jellykit", "/security"), "security");
  assert.equal(parseInitialJellykitView("jellykit", { category: "data" }), "data");
  assert.equal(parseInitialJellykitView("jellykit", "../evil"), null);

  writeJellykitWinState("win-pdf", { activeView: "pdf", query: "merge", selectedSlug: "pdf-merge" });
  writeJellykitWinState("win-img", { activeView: "images", query: "compress", selectedSlug: "image-compress" });
  assert.deepEqual(readJellykitWinState("win-pdf", "pdf"), { activeView: "pdf", query: "merge", selectedSlug: "pdf-merge" });
  assert.deepEqual(readJellykitWinState("win-img", "images"), { activeView: "images", query: "compress", selectedSlug: "image-compress" });
  clearWinState("win-pdf");
  assert.deepEqual(readJellykitWinState("win-pdf", "pdf"), { activeView: "pdf", query: "", selectedSlug: null });
  assert.equal(readJellykitWinState("win-img", "images").query, "compress");
  clearAllWinState();
});

test("shell registry exposes category windows without flooding pinned dock", () => {
  const jellykitApps = [
    "jellykit", "jellykit-pdf", "jellykit-images",
    "jellykit-video", "jellykit-audio", "jellykit-developer",
  ];
  for (const id of jellykitApps) {
    assert.equal(APP_SLUGS[id], id);
    assert.ok(DOCK_APPS.some((entry) => entry.app === id), `missing DOCK_APPS entry ${id}`);
    assert.equal(PINNED_DOCK_APPS.has(id), false, `${id} must not flood pinned dock`);
  }
  assert.equal(listJellykitViews().length, 15);
  const commands = buildShellCommands({
    authenticated: true,
    role: "owner",
    onRefresh: () => {},
    onControlCenter: () => {},
    onForceQuit: () => {},
    onLock: () => {},
    onShortcuts: () => {},
    onSignOut: () => {},
    onOpenApp: () => {},
  });
  for (const id of ["security", "data", "text", "design", "career", "business", "social", "utilities", "files", "media"]) {
    assert.ok(commands.some((cmd) => cmd.id === `jellykit-${id}`), `missing command for jellykit-${id}`);
  }
});
