import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLAIM_THRESHOLD_PX,
  HOLD_MS,
  classifySwipe,
  createSwipeTracker,
  cycleWindowId,
  gestureIntent,
  swipeThresholds,
} from "../src/lib/shell/ios-gestures.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The iOS shell is split into IosHomeScreen and its parts; the wiring checks below read them together.
const SHELL_FILES = ["IosHomeScreen.svelte", "IosStatusBar.svelte", "IosDock.svelte", "IosHomeIndicator.svelte",
  "IosAppLibrary.svelte", "ios-gesture-surface.svelte.ts"].map((file) => path.join(HERE, "../src/lib/shell", file));
const SHELL_SRC = SHELL_FILES.map((file) => readFileSync(file, "utf8")).join("\n");
const HOME_SRC = readFileSync(SHELL_FILES[0], "utf8");
const INDICATOR_SRC = readFileSync(SHELL_FILES[3], "utf8");
const PHONE = { width: 390, height: 844 };

function stubClock(start = 0) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

test("swipeThresholds scales with viewport and stays inside thumb-reach bounds", () => {
  const phone = swipeThresholds(390, 844);
  assert.ok(phone.up >= 42 && phone.up <= 96, `up threshold out of range: ${phone.up}`);
  assert.ok(phone.down >= 56 && phone.down <= 120, `down threshold out of range: ${phone.down}`);
  assert.ok(phone.horizontal >= 56 && phone.horizontal <= 160, `horizontal threshold out of range: ${phone.horizontal}`);
  assert.equal(phone.hold, HOLD_MS);

  const wide = swipeThresholds(1024, 768);
  assert.ok(wide.horizontal > phone.horizontal, "wider viewport needs a longer horizontal swipe");
  assert.ok(wide.down < swipeThresholds(390, 1400).down, "taller viewport wants more downward travel");

  const degenerate = swipeThresholds(Number.NaN, 0);
  assert.deepEqual(degenerate, swipeThresholds(390, 844), "invalid viewport falls back to the 390x844 phone");
});

test("classifySwipe maps each direction to its shell action", () => {
  const base = { holdMs: 0, fromTopEdge: false, ...PHONE };
  assert.equal(classifySwipe({ ...base, dx: 4, dy: -120 }), "home", "quick swipe up goes home");
  assert.equal(classifySwipe({ ...base, dx: 4, dy: -120, holdMs: HOLD_MS }), "app-switcher", "swipe up plus hold opens the app switcher");
  assert.equal(classifySwipe({ ...base, dx: 120, dy: 6 }), "previous-window", "swipe right goes to the previous window");
  assert.equal(classifySwipe({ ...base, dx: -120, dy: 6 }), "next-window", "swipe left goes to the next window");
  assert.equal(
    classifySwipe({ ...base, dx: 4, dy: 130, fromTopEdge: true }),
    "control-center",
    "pull down from the top safe area opens Control Center",
  );
});

test("classifySwipe ignores short, diagonal, and off-edge gestures", () => {
  const base = { holdMs: 0, fromTopEdge: false, ...PHONE };
  assert.equal(classifySwipe({ ...base, dx: 5, dy: -12 }), null, "a tap is not a swipe");
  assert.equal(classifySwipe({ ...base, dx: 4, dy: 130 }), null, "pull down outside the top edge is not Control Center");
  assert.equal(classifySwipe({ ...base, dx: 70, dy: -80 }), null, "a 45 degree drag claims neither axis");
  assert.equal(
    classifySwipe({ ...base, dx: 4, dy: -120, allowVertical: false }),
    null,
    "a surface that does not own vertical scroll never claims a vertical swipe",
  );
  assert.equal(
    classifySwipe({ ...base, dx: 120, dy: 6, allowHorizontal: false }),
    null,
    "a surface that does not own horizontal scroll never claims a horizontal swipe",
  );
});

test("gestureIntent resolves the dominant axis only past the claim threshold", () => {
  assert.equal(gestureIntent(3, 4), null, "sub-threshold travel stays a tap");
  assert.equal(gestureIntent(CLAIM_THRESHOLD_PX + 1, 2), "horizontal");
  assert.equal(gestureIntent(2, -(CLAIM_THRESHOLD_PX + 1)), "vertical");
});

test("swipe tracker turns a resting release into the hold variant", () => {
  const clock = stubClock();
  const tracker = createSwipeTracker(clock.now);

  tracker.start({ x: 200, y: 700 }, { ...PHONE, fromTopEdge: false });
  tracker.move({ x: 200, y: 600 });
  assert.equal(tracker.end({ x: 200, y: 600 }), "home", "a quick upward flick goes home");

  tracker.start({ x: 200, y: 700 }, { ...PHONE, fromTopEdge: false });
  tracker.move({ x: 200, y: 600 });
  clock.advance(HOLD_MS + 40);
  assert.equal(tracker.end({ x: 200, y: 600 }), "app-switcher", "staying still before release opens the app switcher");

  tracker.start({ x: 200, y: 700 }, { ...PHONE, fromTopEdge: false });
  tracker.move({ x: 200, y: 600 });
  clock.advance(HOLD_MS + 40);
  tracker.move({ x: 200, y: 560 });
  assert.equal(tracker.end({ x: 200, y: 560 }), "home", "moving again clears the hold and reverts to home");
});

test("swipe tracker handles horizontal cycling, top-edge pull, and reset", () => {
  const clock = stubClock();
  const tracker = createSwipeTracker(clock.now);

  tracker.start({ x: 300, y: 400 }, { ...PHONE, fromTopEdge: false });
  assert.equal(tracker.active, true);
  assert.equal(tracker.end({ x: 120, y: 404 }), "next-window");

  tracker.start({ x: 100, y: 300 }, { ...PHONE, fromTopEdge: true });
  assert.equal(tracker.end({ x: 100, y: 460 }), "control-center");

  tracker.start({ x: 100, y: 300 }, { ...PHONE, fromTopEdge: false });
  tracker.cancel();
  assert.equal(tracker.active, false);
  assert.equal(tracker.end({ x: 100, y: 700 }), null, "a cancelled pointer stream produces no action");
});

test("cycleWindowId walks the store order in both directions and wraps", () => {
  const order = ["w1", "w2", "w3"];
  assert.equal(cycleWindowId(order, "w2", "next-window"), "w3");
  assert.equal(cycleWindowId(order, "w2", "previous-window"), "w1");
  assert.equal(cycleWindowId(order, "w3", "next-window"), "w1", "next wraps to the head");
  assert.equal(cycleWindowId(order, "w1", "previous-window"), "w3", "previous wraps to the tail");
  assert.equal(cycleWindowId(order, null, "next-window"), "w1");
  assert.equal(cycleWindowId(order, null, "previous-window"), "w1");
  assert.equal(cycleWindowId(["solo"], "solo", "next-window"), "solo");
  assert.equal(cycleWindowId([], "w1", "next-window"), null);
  assert.equal(cycleWindowId(order, "gone", "next-window"), "w1", "an unknown focus starts from the head");
});

test("IosHomeScreen wires Pointer Events, keeps the button, and does not steal page scroll", () => {
  for (const marker of ["pointerdown", "pointermove", "pointerup", "pointercancel", "setPointerCapture"]) {
    assert.equal(SHELL_SRC.includes(marker), true, `IosHomeScreen must handle ${marker}`);
  }
  assert.match(SHELL_SRC, /setPointerCapture\?\.\(event\.pointerId\)/, "the claiming surface captures the pointer");

  const indicators = INDICATOR_SRC.split("<button").filter((chunk) =>
    /class="ios-home-indicator[^"]*"/.test(chunk),
  );
  assert.equal(indicators.length, 1, "IosHomeIndicator renders the home indicator as one button");
  const [chunk] = indicators;
  assert.equal(chunk.includes("type=\"button\""), true, "home indicator stays a real button");
  assert.equal(chunk.includes("onclick={onHome}"), true, "onclick keeps keyboard and assistive tech working");
  assert.equal(chunk.includes("aria-label="), true, "home indicator keeps an accessible name");
  // Both the dock and the open-app sheet render it, and both route the click through the gesture surface.
  assert.match(HOME_SRC, /\{@render homeIndicator\(false\)\}/);
  assert.match(HOME_SRC, /\{@render homeIndicator\(true\)\}/);
  assert.match(HOME_SRC, /onHome=\{gestures\.homeClick\}/);

  assert.equal(
    SHELL_SRC.includes("touch-action: none;"),
    true,
    "home indicator must declare touch-action so the swipe is not stolen by scroll",
  );
  assert.match(
    SHELL_SRC,
    /touch-action:\s*pan-x;/,
    "the status bar must leave horizontal panning to the browser while owning the vertical pull",
  );
  assert.equal(
    SHELL_SRC.includes("data-reduced-motion"),
    true,
    "reduced motion must be honoured before any drag affordance is shown",
  );
  assert.equal(SHELL_SRC.includes("\u2014"), false, "IosHomeScreen must contain zero em dashes");
  const longest = Math.max(...SHELL_SRC.split("\n").map((line) => line.length));
  assert.ok(longest <= 400, `IosHomeScreen has a ${longest} char line (limit 400)`);
});
