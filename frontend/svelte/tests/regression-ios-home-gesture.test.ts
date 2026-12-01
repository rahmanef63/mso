// Regression harness: the iOS home indicator must respond to a swipe, not only a click.
//
// The affordance is "flick up from the home indicator and you leave the open window",
// which every iPhone user does by instinct. Before the fix the indicator was a plain
// button, so the gesture was missing entirely.
//
// These assertions are affordance-level: they pin the intent mapping and the fact that
// the shell wires a pointer gesture to it, not any particular pointer-tracking
// implementation. They import the real helper API, not a name we invented.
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
        `TODO ${PROVIDER} must provide classifySwipe / gestureIntent from that path.`,
    );
  }
}

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("a quick swipe up from the home indicator means home", async () => {
  const { classifySwipe } = await loadGestureHelper();
  const action = classifySwipe({
    dx: 0, dy: -120, holdMs: 0, fromTopEdge: false, width: 390, height: 844,
    allowVertical: true,
  });
  assert.equal(action, "home", "swipe up must resolve to the home action");
});

test("swipe up and hold opens the app switcher instead of going home", async () => {
  const { classifySwipe, HOLD_MS } = await loadGestureHelper();
  const action = classifySwipe({
    dx: 0, dy: -120, holdMs: HOLD_MS + 40, fromTopEdge: false, width: 390, height: 844,
    allowVertical: true,
  });
  assert.equal(action, "app-switcher", "holding after an upward swipe must open the switcher");
});

test("a horizontal swipe cycles windows and a top-edge pull opens control center", async () => {
  const { classifySwipe } = await loadGestureHelper();
  const left = classifySwipe({
    dx: -140, dy: 0, holdMs: 0, fromTopEdge: false, width: 390, height: 844,
    allowHorizontal: true,
  });
  assert.ok(
    left === "previous-window" || left === "next-window",
    `horizontal swipe must cycle windows, got ${left}`,
  );
  const down = classifySwipe({
    dx: 0, dy: 140, holdMs: 0, fromTopEdge: true, width: 390, height: 844,
    allowVertical: true,
  });
  assert.equal(down, "control-center", "pull down from the top edge must open control center");
});

test("vertical swipes are not claimed on surfaces that do not own them", async () => {
  const { classifySwipe } = await loadGestureHelper();
  const action = classifySwipe({
    dx: 0, dy: -160, holdMs: 0, fromTopEdge: false, width: 390, height: 844,
    allowVertical: false,
  });
  assert.equal(
    action, null,
    "a surface that does not own vertical gestures must not steal page scroll",
  );
});

test("the shell wires a pointer gesture onto the home indicator, not only onclick", () => {
  const shell = readRel("../src/lib/shell/IosHomeScreen.svelte");
  assert.match(shell, /pointerdown/i, "the shell must handle pointerdown on the indicator");
  assert.match(shell, /pointerup|pointercancel/i, "the gesture must have a release/cancel path");
  assert.match(shell, /onclick/i, "the button path must survive for keyboard and AT");
});
