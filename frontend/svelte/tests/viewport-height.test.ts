import { test } from "node:test";
import assert from "node:assert/strict";
import { effectiveVisualViewportHeight, isStandaloneDisplayMode } from "../src/lib/shell/viewport-height.ts";

test("effectiveVisualViewportHeight prefers an unzoomed visual viewport height", () => {
  assert.equal(effectiveVisualViewportHeight(900, 812, 1), 812);
  assert.equal(effectiveVisualViewportHeight(900, 812, 1.004), 812);
  assert.equal(effectiveVisualViewportHeight(900, 812, undefined), 812);
  assert.equal(effectiveVisualViewportHeight(900, 812, null), 812);
});

test("effectiveVisualViewportHeight rounds fractional visual heights", () => {
  assert.equal(effectiveVisualViewportHeight(900, 812.6, 1), 813);
  assert.equal(effectiveVisualViewportHeight(900, 811.4, 1), 811);
});

test("effectiveVisualViewportHeight ignores a pinch-zoomed visual viewport", () => {
  assert.equal(effectiveVisualViewportHeight(900, 405, 1.5), 900);
  assert.equal(effectiveVisualViewportHeight(812.4, 300, 2), 812);
});

test("effectiveVisualViewportHeight falls back to innerHeight when the visual height is unusable", () => {
  assert.equal(effectiveVisualViewportHeight(900), 900);
  assert.equal(effectiveVisualViewportHeight(900, null, 1), 900);
  assert.equal(effectiveVisualViewportHeight(900, 0, 1), 900);
  assert.equal(effectiveVisualViewportHeight(900, Number.NaN, 1), 900);
});

test("effectiveVisualViewportHeight never returns a non-positive height", () => {
  assert.equal(effectiveVisualViewportHeight(0), 1);
  assert.equal(effectiveVisualViewportHeight(-40), 1);
  assert.equal(effectiveVisualViewportHeight(0, -10, 1), 1);
});

function fakeWindow(overrides: {
  standalone?: boolean;
  standaloneMatch?: boolean;
  fullscreenMatch?: boolean;
} = {}): Window {
  const { standalone, standaloneMatch = false, fullscreenMatch = false } = overrides;
  return {
    navigator: standalone === undefined ? {} : { standalone },
    matchMedia: (query: string) => ({
      matches: query === "(display-mode: standalone)" ? standaloneMatch : fullscreenMatch,
    }),
  } as unknown as Window;
}

test("isStandaloneDisplayMode rejects a missing or ordinary browser window", () => {
  assert.equal(isStandaloneDisplayMode(null), false);
  assert.equal(isStandaloneDisplayMode(undefined), false);
  assert.equal(isStandaloneDisplayMode(fakeWindow()), false);
});

test("isStandaloneDisplayMode accepts the iOS navigator.standalone flag", () => {
  assert.equal(isStandaloneDisplayMode(fakeWindow({ standalone: true })), true);
  assert.equal(isStandaloneDisplayMode(fakeWindow({ standalone: false })), false);
});

test("isStandaloneDisplayMode accepts installed display-mode media queries", () => {
  assert.equal(isStandaloneDisplayMode(fakeWindow({ standaloneMatch: true })), true);
  assert.equal(isStandaloneDisplayMode(fakeWindow({ fullscreenMatch: true })), true);
});

test("isStandaloneDisplayMode tolerates a window without matchMedia", () => {
  const win = { navigator: {} } as unknown as Window;
  assert.equal(isStandaloneDisplayMode(win), false);
});
