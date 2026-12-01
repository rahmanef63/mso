import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("self-update asset-graph readiness budget", () => {
  it("gives the probe the helper's full 60s ceiling, not a 30s guess", () => {
    const inner = read("scripts/self-update.sh");
    expect(inner).toContain('node scripts/check-served-assets.mjs "$ASSET_BASE" --wait-ms 60000');
    // A 30s budget reported a finished deploy as FAILED: MainPID appears in ~6s but
    // root HTTP 200 measured 14.8s idle on the reference host, and longer under load.
    expect(inner).not.toContain("--wait-ms 30000");
  });

  it("keeps the probe budget inside the helper's documented bound", () => {
    const lib = read("scripts/lib/served-assets.mjs");
    // waitForServedRoot rejects timeoutMs outside 1..60000, so 60000 is the ceiling.
    expect(lib).toContain("timeoutMs > 60_000");
    const inner = read("scripts/self-update.sh");
    const match = /--wait-ms (\d+)/.exec(inner);
    expect(match).not.toBeNull();
    const budget = Number(match![1]);
    expect(budget).toBeGreaterThanOrEqual(1);
    expect(budget).toBeLessThanOrEqual(60_000);
  });

  it("still treats a broken asset graph as a failure, not a warning", () => {
    const inner = read("scripts/self-update.sh");
    const probe = inner.indexOf("check-served-assets.mjs");
    expect(probe).toBeGreaterThan(0);
    // the probe must be guarded by die, so a missing asset can never pass silently
    expect(inner.slice(probe, probe + 400)).toContain("|| die");
  });
});
