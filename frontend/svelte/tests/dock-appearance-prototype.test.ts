import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DOCK_ICON_MAX_PX,
  DOCK_ICON_MIN_PX,
  DOCK_SIZE_PX,
  dockCursorForMagnify,
  dockFit,
  dockIconPx,
  dockMagnifyOptions,
  readLegacyDockRecord,
  resolveDockMagnify,
  resolveDockSize,
  type DockSizeChoice,
} from "../src/lib/shell/dock-appearance.ts";
import type { StorageLike } from "../src/lib/shell/shell-prefs-store.ts";

// Prototype tests for the two v1 dock preferences v2 has no equivalent for, plus
// the wide/narrow component fixture: the same dockFit the component now calls.
// Records are synthetic; nothing is migrated and nothing is rendered.

const CHOICES: readonly DockSizeChoice[] = ["auto", "small", "medium", "large"];

/** The dock as MacosDock builds it: one separator, the system trio plus apps. */
const WIDE = { viewportWidth: 1440, viewportHeight: 900, isVertical: false, count: 12, seps: 1, chipReserve: 0 };
const NARROW = { viewportWidth: 390, viewportHeight: 844, isVertical: false, count: 12, seps: 1, chipReserve: 0 };
const PHONE = { viewportWidth: 320, viewportHeight: 640, isVertical: false, count: 5, seps: 1, chipReserve: 0 };

function storageOf(entries: Record<string, string>): StorageLike {
  return {
    getItem: (key: string) => (Object.hasOwn(entries, key) ? entries[key]! : null),
    setItem: () => {},
  };
}

test("an empty v2 record and an empty legacy record keep today's behaviour", () => {
  assert.equal(resolveDockSize({}, null), "auto");
  assert.equal(resolveDockSize(null, null), "auto");
  assert.equal(resolveDockMagnify({}, null), true);
  assert.deepEqual(dockMagnifyOptions(true), { range: 138, maxScale: 1.42 });
});

test("malformed legacy records fall back to the defaults instead of throwing", () => {
  for (const legacy of [null, "large", 42, [], { size: "huge" }, { size: 50 }, { size: "auto" }]) {
    assert.equal(resolveDockSize({}, legacy), "auto", JSON.stringify(legacy));
  }
  for (const legacy of [null, "false", 0, [], { magnify: "no" }, { magnify: 1 }]) {
    assert.equal(resolveDockMagnify({}, legacy), true, JSON.stringify(legacy));
  }
  assert.equal(readLegacyDockRecord(storageOf({ "sv:dock": "{not json" })), null);
  assert.equal(readLegacyDockRecord(storageOf({})), null);
  assert.equal(readLegacyDockRecord(null), null);
});

test("the component fit is unchanged on a wide stage and goes cramped on a narrow one", () => {
  // Wide: room 1404 - 8*11 - 9 - 107 = 1200, /11 -> 109 -> capped at MAX_ICON.
  assert.deepEqual(dockFit(WIDE), { base: 52, cramped: false });
  // Narrow: same slots, phone-ish width -> the fit falls to the floor and is cramped.
  assert.equal(dockFit(NARROW).base, DOCK_ICON_MIN_PX);
  assert.equal(dockFit(NARROW).cramped, true);
  assert.equal(dockFit(PHONE).cramped, true, "viewport < 768 is always cramped");
  // A vertical (mobile) dock measures the height instead of the width.
  assert.equal(dockFit({ ...NARROW, isVertical: true }).cramped, true);
  // Minimized-window chips reserve room and only shrink the fit.
  assert.ok(dockFit({ ...WIDE, chipReserve: 260 }).base <= dockFit(WIDE).base);
});

test("v1's 40/50/64 is a ceiling-respecting capability, so nothing can clip", () => {
  assert.deepEqual(DOCK_SIZE_PX, { small: 40, medium: 50, large: 64 });
  for (const fixture of [WIDE, NARROW, PHONE]) {
    const { base } = dockFit(fixture);
    // auto reproduces the fit exactly, so wiring this in cannot change today's dock.
    assert.equal(dockIconPx("auto", base), base);
    for (const choice of CHOICES) {
      const px = dockIconPx(choice, base);
      assert.ok(px >= DOCK_ICON_MIN_PX, `${choice} ${px}`);
      assert.ok(px <= base, `${choice} ${px} must not exceed the fitted base ${base}`);
      // The dock's own length math uses the fitted base, so exceeding it is what
      // would have clipped on the narrow stage.
      assert.ok(px <= DOCK_ICON_MAX_PX);
    }
  }
  // Concretely: large can only reach the fit, small can actually shrink.
  assert.equal(dockIconPx("large", 52), 52);
  assert.equal(dockIconPx("small", 52), 40);
  assert.equal(dockIconPx("medium", 52), 50);
  assert.equal(dockIconPx("large", 38), 38);
  assert.equal(dockIconPx("small", 30), DOCK_ICON_MIN_PX);
  // Fractional fits round rather than producing half pixels.
  assert.equal(dockIconPx("auto", 44.6), 45);
});

test("a v1 magnify:false record disables magnification", () => {
  assert.equal(resolveDockMagnify({}, { size: "large", magnify: false }), false);
  assert.equal(dockMagnifyOptions(false), null);
  assert.equal(resolveDockMagnify({}, { magnify: true }), true);
});

test("an explicit v2 value wins over the legacy record, including at the default", () => {
  assert.equal(resolveDockSize({ dockSize: "small" }, { size: "large" }), "small");
  assert.equal(resolveDockSize({ dockSize: "auto" }, { size: "large" }), "auto");
  assert.equal(resolveDockMagnify({ dockMagnify: true }, { magnify: false }), true);
  assert.equal(resolveDockMagnify({ dockMagnify: false }, { magnify: true }), false);
  assert.equal(resolveDockSize({ dockSize: "gigantic" }, { size: "medium" }), "medium");
  assert.equal(resolveDockMagnify({ dockMagnify: "yes" }, { magnify: false }), false);
});

test("magnification is gated by the preference, reduced motion and cramped fit", () => {
  const base = { enabled: true, reducedMotion: false, cramped: false, cursor: 30 };
  assert.equal(dockCursorForMagnify(base), 30);
  assert.equal(dockCursorForMagnify({ ...base, enabled: false }), null);
  assert.equal(dockCursorForMagnify({ ...base, reducedMotion: true }), null);
  assert.equal(dockCursorForMagnify({ ...base, cramped: true }), null);
  assert.equal(dockCursorForMagnify({ ...base, cursor: null }), null);
});

test("the legacy record is read without writing storage", () => {
  let writes = 0;
  const storage: StorageLike = {
    getItem: () => JSON.stringify({ size: "large", magnify: false }),
    setItem: () => { writes += 1; },
  };
  assert.deepEqual(readLegacyDockRecord(storage), { size: "large", magnify: false });
  assert.equal(writes, 0);
});
