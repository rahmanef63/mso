import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveAppIcon } from "../src/lib/shell/app-icons.ts";

// The brand artwork path is the part worth pinning: it decides whether a dock tile
// shows the real product mark or a generated squircle, and a wrong answer here is a
// missing logo on a shipped surface rather than a type error.

test("apps with official artwork resolve to that artwork, not a generated squircle", () => {
  for (const [app, src] of [
    ["camoufox", "/brand/official/camoufox.webp"],
    ["n8n", "/brand/official/n8n.webp"],
    ["infra", "/brand/official/dokploy.webp"],
    ["apps", "/brand/official/openclaw.webp"],
    ["agent-group", "/brand/official/hermes.webp"],
    ["integrations", "/brand/official/composio.webp"],
  ] as const) {
    assert.equal(resolveAppIcon(app, "macos").image, src, `${app} should use its brand file`);
  }
});

test("a transparent logo keeps the tint and scale that make it readable", () => {
  // These sources are logos on transparency. Without the tile colour the mark
  // disappears on a dark dock, and without the scale it touches the rounded edge.
  const infra = resolveAppIcon("infra", "macos");
  assert.equal(infra.brandBg, "#111827");
  assert.equal(infra.brandScale, "70%");

  const apps = resolveAppIcon("apps", "macos");
  assert.equal(apps.brandBg, "#f5fbff");
  assert.equal(apps.brandScale, "84%");

  const integrations = resolveAppIcon("integrations", "macos");
  assert.equal(integrations.brandBg, "#111827");
  assert.equal(integrations.brandScale, "76%");

  // Hermes is a white mark on transparency: it needs the dark tile too, or it vanishes.
  const hermes = resolveAppIcon("agent-group", "macos");
  assert.equal(hermes.brandBg, "#111827");
  assert.equal(hermes.brandScale, "76%");

  // A source that needs neither must not invent a tile.
  const camoufox = resolveAppIcon("camoufox", "macos");
  assert.equal(camoufox.brandBg, undefined);
  assert.equal(camoufox.brandScale, undefined);
});

test("embedded products use one official mark on every platform", () => {
  // An embedded product (T3, n8n, Hermes, Camoufox, ...) is a third-party app the user
  // already knows by its own logo. That logo is the same file on macOS, Windows, iOS and
  // Android; switching it per host theme would be inventing a brand the product does not use.
  for (const app of ["t3", "n8n", "camoufox", "agent-group", "integrations", "apps", "infra", "9router"]) {
    const seen = new Set(
      (["macos", "windows", "ios", "android", "dashboard"] as const).map((c) => resolveAppIcon(app, c).image),
    );
    assert.equal(seen.size, 1, `${app} must resolve the same mark on every platform`);
    assert.match([...seen][0] ?? "", /^\/brand\/official\//, `${app} must come from the brand set`);
  }
});

test("OS shell apps keep a per-platform icon set", () => {
  // The opposite rule, and the reason both paths exist: Files, Settings and Terminal are
  // MSO's own apps and are drawn in the host's idiom. If these ever collapse to one file
  // the Windows taskbar would show macOS artwork.
  for (const app of ["files", "settings", "terminal", "docs", "editor"]) {
    const macos = resolveAppIcon(app, "macos").image;
    const windows = resolveAppIcon(app, "windows").image;
    assert.match(macos ?? "", /^\/app-icons\/macos\//, `${app} macos`);
    assert.match(windows ?? "", /^\/app-icons\/windows\//, `${app} windows`);
    assert.notEqual(macos, windows, `${app} must differ between macOS and Windows`);
    // A shell app must never be routed to the brand set.
    assert.equal(resolveAppIcon(app, "macos").brandBg, undefined, `${app} should not claim a brand tile`);
  }
});

test("brand artwork does not vary by platform", () => {
  // The per-platform /app-icons/{windows,macos}/ sets exist for the generated icons.
  // A brand mark is the same file everywhere, so a Windows dock must not fall back.
  for (const chrome of ["macos", "windows", "ios", "android", "dashboard"] as const) {
    assert.equal(resolveAppIcon("n8n", chrome).image, "/brand/official/n8n.webp", chrome);
  }
});

test("apps without brand artwork still resolve through the icon set", () => {
  // Guard against the brand branch swallowing everything: 'files' has a per-platform
  // file and no brand tile, and must keep coming from /app-icons/.
  const files = resolveAppIcon("files", "macos");
  assert.match(files.image ?? "", /^\/app-icons\/macos\//);
  assert.equal(files.brandBg, undefined);

  const windowsFiles = resolveAppIcon("files", "windows");
  assert.match(windowsFiles.image ?? "", /^\/app-icons\/windows\//);
});

test("every branded app also reports a monogram for the no-image fallback", () => {
  // The tile falls back to a monogram when the image fails; an empty one renders blank.
  for (const app of ["camoufox", "n8n", "infra", "apps", "agent-group", "integrations"]) {
    const visual = resolveAppIcon(app, "macos");
    assert.ok(visual.monogram.length > 0, `${app} has no monogram`);
    assert.ok(visual.gradient.length > 0, `${app} has no gradient`);
  }
});
