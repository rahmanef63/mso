import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Static contract assertions, matching how the rest of this suite pins Svelte
// components: the file IS the contract, because nothing renders these in a unit test.
// Each assertion below names a behaviour that a refactor could silently drop.
const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const squircle = readRel("../src/lib/shell/AppSquircleIcon.svelte");

test("AppSquircleIcon resolves a themed icon and degrades to a glyph", () => {
  // The gradient is painted from the resolved app visual, and the radius is a CSS
  // custom property so a caller can square it off without a new prop surface.
  assert.match(squircle, /resolveAppIcon\(app, chrome\)/);
  assert.match(squircle, /style:--squircle-r=\{radius\}/);
  assert.match(squircle, /showImage \? visual\.brandBg \?\? "transparent" : visual\.gradient/);
  assert.match(squircle, /style:width=\{visual\.brandScale\}/);
  assert.match(squircle, /style:height=\{visual\.brandScale\}/);
  assert.match(squircle, /style:transform=\{visual\.markScale/);
  assert.match(squircle, /src=\{squircleIconDataUri\(app\)\}/);
  // A broken image must not leave an empty tile: onerror flips to the glyph path.
  assert.match(squircle, /failedSrc = visual\.image/);
  assert.match(squircle, /showImage = \$derived\(Boolean\(visual\.image\) && failedSrc !== visual\.image\)/);
  assert.match(squircle, /onerror=\{handleImgError\}/);
  // Decorative: the label lives next to the icon in every caller, so it is aria-hidden.
  assert.match(squircle, /aria-hidden="true"/);
});

test("AppSquircleIcon owns its styles in a sibling stylesheet", () => {
  // Split out so the component stays under the architecture line cap, and so the
  // CSS is skimmable on its own. A regression would put <style> back inline.
  assert.equal(squircle.includes("<style>"), false, "AppSquircleIcon still has an inline <style> block");
  assert.match(squircle, /import "\.\/AppSquircleIcon\.css";/);
  assert.ok(readRel("../src/lib/shell/AppSquircleIcon.css").trim().length > 0, "AppSquircleIcon.css is empty");
});
