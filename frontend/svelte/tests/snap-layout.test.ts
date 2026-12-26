import test from "node:test";
import assert from "node:assert/strict";
import { placeSnapMenu } from "../src/lib/shell/snap-layout.ts";

const area = { top: 28, left: 90, bottom: 540, right: 960 };

test("snap menu clears a side dock and the right edge in both titlebar arrangements", () => {
  const button = { left: 122, right: 168, top: 30, bottom: 70 };
  const windows = placeSnapMenu(area, button, 320, 200, false);
  assert.ok(windows.left > area.left && windows.top === button.bottom);
  const mac = placeSnapMenu(area, { ...button, left: 820, right: 844 }, 320, 200, true);
  assert.ok(mac.left + 320 < area.right);
});

test("snap menu flips above a low window and stays within a short work area", () => {
  const button = { left: 500, right: 540, top: 420, bottom: 460 };
  const low = placeSnapMenu(area, button, 288, 200, false);
  assert.ok(low.top + 200 === button.top);
  const short = placeSnapMenu({ ...area, top: 300 }, button, 288, 200, true);
  assert.ok(short.maxHeight > 0 && short.maxHeight < 200);
  assert.ok(short.top >= 300 && short.top + short.maxHeight === button.top);
});
