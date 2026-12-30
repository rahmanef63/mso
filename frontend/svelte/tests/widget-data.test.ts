import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDuration, formatPct, readWidget, widgetTitle } from "../src/lib/shell/widget-data.ts";
import type { SysStats } from "../src/lib/host-api.ts";

const FULL: SysStats = {
  cpu: { pct: 42, cores: 4 },
  mem: { used: 8 * 1024 ** 3, total: 16 * 1024 ** 3 },
  disk: { used: 250 * 1024 ** 3, total: 1000 * 1024 ** 3 },
  net: { rx: 1024 * 1024, tx: 512 * 1024 },
  uptime: 3 * 86_400 + 4 * 3_600,
};

test("each data widget reads its own field", () => {
  assert.equal(readWidget("cpu", FULL)?.value, "42%");
  assert.equal(readWidget("cpu", FULL)?.detail, "4 cores");
  assert.equal(readWidget("mem", FULL)?.pct, 50);
  assert.equal(readWidget("disk", FULL)?.pct, 25);
  assert.equal(readWidget("uptime", FULL)?.value, "3d 4h");
  assert.match(readWidget("net", FULL)?.value ?? "", /^↓ /);
  assert.match(readWidget("net", FULL)?.detail ?? "", /^↑ /);
});

test("network distinguishes inactivity from an invalid rate", () => {
  const idle = readWidget("net", { ...FULL, net: { rx: 0, tx: 1024 } });
  assert.deepEqual(idle, { value: "↓ 0 B/s", detail: "↑ 1 KB/s", pct: null });
  const invalid = readWidget("net", { ...FULL, net: { rx: NaN, tx: -1 } });
  assert.deepEqual(invalid, { value: "↓ n/a", detail: "↑ n/a", pct: null });
});

test("network has no meter, because it has no total", () => {
  // A percentage of an unbounded counter would be invented. The card hides the bar
  // when pct is null rather than drawing a full one.
  assert.equal(readWidget("net", FULL)?.pct, null);
  assert.equal(readWidget("uptime", FULL)?.pct, null);
});

test("a missing sample renders a dash, never NaN", () => {
  // This is the failure that would otherwise land on the wallpaper as "NaN%".
  assert.equal(formatPct(NaN), "n/a");
  assert.equal(formatPct(undefined), "n/a");
  assert.equal(formatPct(null), "n/a");
  assert.equal(formatDuration(NaN), "n/a");
  assert.equal(formatDuration(-1), "n/a");
  assert.equal(readWidget("cpu", { ...FULL, cpu: { pct: NaN, cores: 0 } })?.value, "n/a");
});

test("no stats means no reading, so the card does not claim 0%", () => {
  for (const id of ["cpu", "mem", "disk", "net", "uptime"]) {
    assert.equal(readWidget(id, null), null, `${id} must be null without a payload`);
  }
});

test("a zero total does not divide by zero", () => {
  const empty: SysStats = { cpu: { pct: 0, cores: 1 }, mem: { used: 0, total: 0 }, disk: { used: 0, total: 0 }, uptime: 0 };
  assert.equal(readWidget("mem", empty)?.pct, null);
  assert.equal(readWidget("disk", empty)?.pct, null);
  // No total means no honest detail line either.
  assert.equal(readWidget("mem", empty)?.detail, "");
});

test("byte sizes scale and round sensibly", () => {
  const gb = (n: number) => 1024 ** 3 * n;
  const stats: SysStats = { ...FULL, mem: { used: gb(1.5), total: gb(8) } };
  assert.equal(readWidget("mem", stats)?.detail, "1.5 GB of 8.0 GB");
  // Whole bytes and kilobytes stay integers; decimals start above KB.
  const small: SysStats = { ...FULL, mem: { used: 512, total: 1024 } };
  assert.equal(readWidget("mem", small)?.detail, "512 B of 1 KB");
});

test("durations drop to minutes and hours before days", () => {
  assert.equal(formatDuration(90), "1m");
  assert.equal(formatDuration(3_600), "1h 0m");
  assert.equal(formatDuration(86_400), "1d 0h");
});

test("non-data widgets have no reading and keep a readable title", () => {
  for (const id of ["clock", "notes", "embed", "theme"]) {
    assert.equal(readWidget(id, FULL), null, `${id} is not data-backed`);
  }
  assert.equal(widgetTitle("cpu"), "CPU");
  assert.equal(widgetTitle("mem"), "Memory");
  assert.equal(widgetTitle("unlisted-thing"), "unlisted-thing");
});
