// Regression harness: the iOS home indicator must respond to a swipe, not only a click.
//
// The affordance is "flick up from the home indicator and you leave the open window",
// which every iPhone user does by instinct. Today the indicator is a plain button, so
// the gesture is missing entirely. These assertions are deliberately affordance-level:
// they pin the intent mapping and the fact that the shell wires a pointer gesture to it,
// not any particular pointer-tracking implementation.
//
// Lane: shell (iOS gesture lane) must provide `src/lib/shell/ios-gestures.ts` and wire
// it into `IosHomeScreen.svelte`. This file imports the agreed helper path on purpose so
// the suite is red until that lane lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HELPER = "../src/lib/shell/ios-gestures.ts";
const PROVIDER = "shell lane (iOS gesture lane)";

async function loadGestureHelper() {
  try {
    return await import(HELPER);
  } catch (error) {
    assert.fail(
      `Missing gesture helper ${HELPER}: ${(error as Error).message}. ` +
        `TODO ${PROVIDER} must export resolveHomeIndicatorGesture from that path.`,
    );
  }
}

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const home = readRel("../src/lib/shell/IosHomeScreen.svelte");

test("flicking up from the bottom edge asks the shell to go home", async () => {
  const { resolveHomeIndicatorGesture } = await loadGestureHelper();
  const viewport = { viewportHeight: 844, startX: 195 };
  // A normal home flick: starts on the indicator, travels up, and is quick.
  assert.equal(
    resolveHomeIndicatorGesture({ ...viewport, startY: 826, endX: 197, endY: 756, durationMs: 180 }),
    "home",
    "a quick upward flick from the home indicator must mean home",
  );
  // Same flick started higher up the window is a scroll, not a home gesture.
  assert.equal(
    resolveHomeIndicatorGesture({ ...viewport, startY: 500, endX: 197, endY: 430, durationMs: 180 }),
    "none",
    "a swipe that does not start at the bottom edge must not go home",
  );
});

test("gestures that are not a home flick are ignored instead of hijacked", async () => {
  const { resolveHomeIndicatorGesture } = await loadGestureHelper();
  const base = { viewportHeight: 844, startX: 195, startY: 826, endX: 195, endY: 756 };
  assert.equal(
    resolveHomeIndicatorGesture({ ...base, endX: 195, endY: 900, durationMs: 180 }),
    "none",
    "dragging downward must never register as a home flick",
  );
  assert.equal(
    resolveHomeIndicatorGesture({ ...base, durationMs: 2400 }),
    "none",
    "a slow drag must not register as a flick",
  );
  assert.equal(
    resolveHomeIndicatorGesture({ ...base, endX: 380, endY: 780, durationMs: 180 }),
    "none",
    "a sideways swipe must not register as a home flick",
  );
  assert.equal(
    resolveHomeIndicatorGesture({ ...base, endY: 824, durationMs: 180 }),
    "none",
    "a tap-sized move must not register as a home flick",
  );
});

test("the home indicator is a gesture surface, not a click-only button", () => {
  // A pointer gesture has to be attached to the indicator itself, so a swipe is caught
  // before the tap handler and the same element still works for keyboard/assistive input.
  assert.match(home, /class="ios-home-indicator/, "the home indicator element must still exist");
  assert.match(
    home,
    /on(pointerdown|touchstart)=\{/,
    "the home indicator must listen for a pointer/touch gesture",
  );
  assert.match(
    home,
    /resolveHomeIndicatorGesture/,
    "the gesture must resolve through the shell gesture helper, not an inline magic number",
  );
  assert.match(
    home,
    /aria-label="Return to Home screen"/,
    "the gesture surface must keep its accessible name",
  );
});
