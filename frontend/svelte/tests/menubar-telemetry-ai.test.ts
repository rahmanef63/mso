import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createMenuBarStatsController,
  formatCompactBytesPerSec,
  formatCompactPercent,
  formatMemoryPercent,
  formatMenuBarStatsSummary,
  type MenuBarStatsState,
} from "../src/lib/shell/menubar-telemetry.ts";
import {
  createMenuBarAiUsageController,
  summarizeAiUsagePill,
  validateAiUsageSnapshot,
  type MenuBarAiUsageState,
} from "../src/lib/shell/menubar-ai-usage.ts";

test("menubar telemetry formatters render compact CPU, RAM, and network strings", () => {
  assert.equal(formatCompactPercent(18.6), "19%");
  assert.equal(formatCompactPercent(140), "100%");
  assert.equal(formatMemoryPercent(2_000, 8_000), "25%");
  assert.equal(formatCompactBytesPerSec(0), "0B/s");
  assert.equal(formatCompactBytesPerSec(42_500), "43K/s");
  assert.equal(formatCompactBytesPerSec(2_500_000), "2.5M/s");

  assert.equal(
    formatMenuBarStatsSummary({
      cpu: { pct: 24, cores: 4 },
      mem: { used: 4_000, total: 8_000 },
      disk: { used: 10, total: 100 },
      net: { rx: 0, tx: 0 },
      uptime: 1000,
    }),
    "CPU 24% · RAM 50%",
  );
  assert.equal(
    formatMenuBarStatsSummary({
      cpu: { pct: 24, cores: 4 },
      mem: { used: 4_000, total: 8_000 },
      disk: { used: 10, total: 100 },
      net: { rx: 60_000, tx: 40_000 },
      uptime: 1000,
    }),
    "CPU 24% · RAM 50% · NET 100K/s",
  );
});

test("createMenuBarStatsController skips polling when hidden and updates cleanly when visible", async () => {
  const states: MenuBarStatsState[] = [];
  let visible = false;
  let calls = 0;
  const fetcher = (async () => {
    calls += 1;
    return new Response(JSON.stringify({
      cpu: { pct: 12, cores: 4 },
      mem: { used: 1024, total: 4096 },
      disk: { used: 500, total: 1000 },
      net: { rx: 5000, tx: 2000 },
      uptime: 5000,
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  const ctrl = createMenuBarStatsController((s) => states.push(s), {
    fetcher,
    pollMs: 60_000,
    isVisible: () => visible,
  });

  ctrl.start();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls, 0);

  visible = true;
  ctrl.refresh();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  assert.equal(states.at(-1)?.kind, "ready");

  ctrl.stop();
  assert.equal(states.at(-1)?.kind, "idle");
  ctrl.dispose();
});

test("AI usage validator, pill summary, and controller handle ok, owner-denied, and refresh", async () => {
  const valid = validateAiUsageSnapshot({
    enabled: true,
    checkedAt: "2026-12-06T10:00:00.000Z",
    cacheTtlMs: 300_000,
    cached: false,
    providers: [
      {
        id: "claude",
        label: "Claude Code",
        status: "ok",
        plan: "Max",
        checkedAt: "2026-12-06T10:00:00.000Z",
        windows: [{ label: "5h", usedPct: 82, remainingPct: 18, resetsAt: null }],
      },
    ],
  });
  assert.deepEqual(summarizeAiUsagePill(valid), { text: "AI 82%", tone: "warn" });
  assert.deepEqual(summarizeAiUsagePill({ ...valid, enabled: false }), { text: "AI off", tone: "muted" });

  assert.throws(() => validateAiUsageSnapshot({ bad: true }), /invalid/i);

  const seenUrls: string[] = [];
  const states: MenuBarAiUsageState[] = [];
  const fetcher = (async (input: string | URL) => {
    seenUrls.push(String(input));
    if (seenUrls.length === 1) {
      return new Response(JSON.stringify(valid), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "unauthorized" }), { status: 403, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  const ctrl = createMenuBarAiUsageController((s) => states.push(s), {
    fetcher,
    pollMs: 300_000,
    isVisible: () => true,
  });

  ctrl.start();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(seenUrls[0], "/api/v1/sys/ai-usage");
  assert.equal(states.at(-1)?.kind, "ready");

  ctrl.refresh();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(seenUrls[1], "/api/v1/sys/ai-usage?refresh=1");
  const last = states.at(-1);
  assert.equal(last?.kind, "error");
  if (last?.kind === "error") assert.match(last.message, /Owner access/i);

  ctrl.dispose();
});
