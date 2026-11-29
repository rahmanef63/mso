import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Static contract assertions, matching how the rest of this suite pins Svelte
// components: the file IS the contract, because nothing renders these in a unit test.
// Each assertion below names a behaviour that a refactor could silently drop.
const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

const squircle = readRel("../src/lib/shell/AppSquircleIcon.svelte");
const sheet = readRel("../src/lib/shell/AppleSheet.svelte");
const slider = readRel("../src/lib/shell/AppleSlider.svelte");

test("AppSquircleIcon resolves a themed icon and degrades to a glyph", () => {
  // The gradient is painted from the resolved app visual, and the radius is a CSS
  // custom property so a caller can square it off without a new prop surface.
  assert.match(squircle, /resolveAppIcon\(app, chrome\)/);
  assert.match(squircle, /--squircle-r: \$\{radius\}/);
  // The tile paints the brand background when the artwork needs one, and the generated
  // gradient otherwise. Asserting only `gradient` broke the moment brand tiles landed.
  assert.match(squircle, /background: \$\{visual\.brandBg \?\? visual\.gradient\}/);
  // A broken image must not leave an empty tile: onerror flips to the glyph path.
  assert.match(squircle, /failedSrc = visual\.image/);
  assert.match(squircle, /showImage = \$derived\(Boolean\(visual\.image\) && failedSrc !== visual\.image\)/);
  assert.match(squircle, /onerror=\{handleImgError\}/);
  // Decorative: the label lives next to the icon in every caller, so it is aria-hidden.
  assert.match(squircle, /aria-hidden="true"/);
});

test("AppleSheet is a labelled modal with escape and backdrop dismissal", () => {
  assert.match(sheet, /role="dialog"/);
  assert.match(sheet, /aria-modal="true"/);
  assert.match(sheet, /aria-label=\{title\}/);
  assert.match(sheet, /tabindex="-1"/);
  // Focus moves into the dialog on open, via tick so the node exists first.
  assert.match(sheet, /dialogEl\?\.focus\(\)/);
  assert.match(sheet, /bind:this=\{dialogEl\}/);
  // Escape closes; a backdrop click closes only when the backdrop itself is the target.
  assert.match(sheet, /event\.key === "Escape"/);
  assert.match(sheet, /onkeydown=\{handleWindowKeydown\}/);
  assert.match(sheet, /event\.target === event\.currentTarget/);
  assert.match(sheet, /if \(event\.target === event\.currentTarget\) \{\s*onClose\(\);/);
});

test("AppleSheet renders the three sheet modes without inventing a fourth", () => {
  assert.match(sheet, /kind: "share" \| "actions" \| "form"/);
  assert.match(sheet, /kind === "share" && shareApps\.length > 0/);
  assert.match(sheet, /kind === "form" && children/);
  // Actions always render; the separator only appears under a populated share grid.
  assert.match(sheet, /actions\.length > 0/);
  assert.match(sheet, /has-top-sep=\{kind === "share" && shareApps\.length > 0\}/);
  assert.match(sheet, /data-sheet-kind=\{kind\}/);
});

test("AppleSheet keeps a mobile presentation with a separate cancel affordance", () => {
  assert.match(sheet, /class:is-mobile=\{isMobile\}/);
  assert.match(sheet, /aos-sheet-grabber/);
  assert.match(sheet, /aos-sheet-cancel-card/);
  // The desktop close button is intentionally absent on mobile: the grabber and the
  // cancel card carry that job, and two dismiss targets on a phone is a trap.
  assert.match(sheet, /\{#if !isMobile\}\s*<button\s*type="button"\s*class="aos-sheet-close"/);
});

test("AppleSheet maps a semantic icon name to a sprite reference, or nothing", () => {
  // Three cases matter: an explicit sprite id, a bare semantic name, and something
  // that is neither. The last must render no icon rather than a broken <use>.
  const body = sheet.slice(sheet.indexOf("function iconHref"));
  assert.match(body, /if \(icon\.startsWith\("g-"\)\) return `#\$\{icon\}`/);
  assert.match(body, /return `#g-\$\{icon\.toLowerCase\(\)\}`/);
  assert.match(body, /return null;/);
  assert.match(sheet, /const href = iconHref\(action\.icon\)/);
  assert.match(sheet, /#if href\}/);
});

test("AppleSlider delegates range semantics to a native input, not a fake slider", () => {
  // A hand-built role="slider" has to reimplement aria-valuenow, arrow keys, Home/End
  // and screen-reader announcements. This component uses a real <input type="range">,
  // which already has all of that, and paints its own track underneath. Asserting the
  // native element is the point: swapping it for a div would silently lose the lot.
  assert.match(slider, /<input\s+type="range"/);
  assert.match(slider, /aria-label=\{ariaLabel\}/);
  assert.match(slider, /min=\{safeMin\}/);
  assert.match(slider, /max=\{safeMax\}/);
  assert.match(slider, /value=\{clamped\}/);
  assert.match(slider, /oninput=\{handleRangeInput\}/);
  // Out-of-range props are clamped rather than trusted; a caller passing max < min
  // must not produce a division by zero in the ratio.
  assert.match(slider, /Math\.max\(safeMin, Math\.min\(safeMax, value\)\)/);
  assert.match(slider, /max > safeMin \? max : safeMin \+ 100/);
  // Pointer dragging is an addition, not the only input path.
  assert.match(slider, /onpointerdown=\{handlePointerDown\}/);
  assert.match(slider, /setPointerCapture/);
});

test("AppleSlider resolves its sprite alias instead of hard-coding one glyph", () => {
  assert.match(slider, /SPRITE_ALIASES/);
  assert.match(slider, /brightness: "g-sun"/);
  assert.match(slider, /volume: "g-speaker"/);
});

test("all three own their styles in a sibling stylesheet", () => {
  // Split out so each component stays under the 220-line architecture ratchet, and so
  // the CSS is skimmable on its own. A regression would put <style> back inline and
  // push AppleSheet past the cap.
  for (const [name, source] of [["AppSquircleIcon", squircle], ["AppleSheet", sheet], ["AppleSlider", slider]]) {
    assert.equal(source.includes("<style>"), false, `${name} still has an inline <style> block`);
    assert.match(source, new RegExp(`import "\\./${name}\\.css";`), `${name} does not import its stylesheet`);
    assert.ok(readRel(`../src/lib/shell/${name}.css`).trim().length > 0, `${name}.css is empty`);
  }
});
