import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { appGlyphMarkup, resolveAppIcon } from "../src/lib/shell/app-icons.ts";
import { DOCK_APPS, APP_SLUGS } from "../src/lib/shell/shell-registry.ts";
import { DESKTOP_ICONS } from "../src/lib/shell/desktop-icons-data.ts";

const apps = new Set([...Object.keys(APP_SLUGS), ...[...DOCK_APPS, ...DESKTOP_ICONS].map(item => item.app)]);

for (const chrome of ["macos", "windows", "ios", "android", "dashboard"] as const) {
  test(`${chrome} has distinct, available artwork for every registered app`, () => {
    const sources = new Map<string, string>();
    for (const app of apps) {
      const { image } = resolveAppIcon(app, chrome);
      assert.ok(image, app);
      assert.ok(!sources.has(image), `${app} shares an icon with ${sources.get(image)}`);
      sources.set(image, app);
      if (image.startsWith("data:")) {
        assert.ok(decodeURIComponent(image).includes(appGlyphMarkup(app)), app);
      } else {
        const data = readFileSync(new URL(`../../../public${image}`, import.meta.url));
        assert.equal(data.toString("ascii", 8, 12), "WEBP", app);
      }
    }
  });
}

test("every registered app retains its own symbol after image load errors", () => {
  const glyphs = new Set<string>();
  for (const app of apps) {
    const glyph = appGlyphMarkup(app);
    assert.notEqual(glyph, appGlyphMarkup("unknown"), app);
    assert.ok(!glyphs.has(glyph), app);
    glyphs.add(glyph);
  }
});

test("unknown feature names cannot select inherited properties or inject SVG", () => {
  for (const name of ["constructor", "__proto__", "toString", "<script>"]) {
    const icon = resolveAppIcon(name, "macos");
    assert.equal(icon.image, resolveAppIcon("unknown", "macos").image);
  }
});
