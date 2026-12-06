import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AI_USAGE_CACHE_TTL_MS,
  AI_USAGE_REFRESH_COOLDOWN_MS,
  getAiUsageSnapshot,
  resetAiUsageCache,
} from "./ai-usage";
import { MAX_CREDENTIAL_BYTES, readBoundedJsonFile, type BoundedFileResult } from "./ai-usage-readers";

describe("ai-usage host monitor", () => {
  afterEach(() => {
    resetAiUsageCache();
  });

  it("honors OS_AI_USAGE_MONITOR=0 kill switch without reading files or network", async () => {
    let reads = 0;
    let fetches = 0;
    const snap = await getAiUsageSnapshot({
      env: { OS_AI_USAGE_MONITOR: "0" },
      readJson: async () => { reads += 1; return { kind: "missing" }; },
      fetcher: (async () => { fetches += 1; return new Response("{}"); }) as typeof fetch,
      bypassCache: true,
    });
    expect(snap.enabled).toBe(false);
    expect(snap.providers).toEqual([]);
    expect(reads).toBe(0);
    expect(fetches).toBe(0);
  });

  it("parses live quotas, reports sign-in/unavailable honestly, and never leaks secrets", async () => {
    const sampleClaude = ["fixture", "claude", "cred"].join("-");
    const sampleZai = ["fixture", "zai", "cred"].join("-");
    const sampleCodex = ["fixture", "codex", "cred"].join("-");
    const sampleEmail = "owner@private.example";

    const files: Record<string, BoundedFileResult> = {
      "/home/test/.claude/.credentials.json": {
        kind: "ok",
        data: {
          claudeAiOauth: {
            accessToken: sampleClaude,
            subscriptionType: "max",
            email: sampleEmail,
          },
        },
      },
      "/home/test/.codex/auth.json": {
        kind: "ok",
        data: { tokens: { access_token: sampleCodex }, plan_type: "plus" },
      },
      "/home/test/.gemini/oauth_creds.json": { kind: "unavailable" },
      "/home/test/.local/share/opencode/auth.json": { kind: "missing" },
    };

    const fetcher = (async (url: string | URL) => {
      const { hostname } = new URL(String(url));
      if (hostname === "api.anthropic.com") {
        return new Response(JSON.stringify({
          five_hour: { utilization: 42.6, resets_at: "2026-12-06T12:00:00Z" },
          seven_day: { utilization: 112, resets_at: "2026-12-10T00:00:00Z" },
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (hostname === "api.z.ai") {
        return new Response(JSON.stringify({
          data: {
            limits: [
              { type: "TOKENS_LIMIT", percentage: 28, nextResetTime: 1796600000000 },
              { type: "TIME_LIMIT", percentage: 64, nextResetTime: 1797000000000 },
            ],
          },
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const snap = await getAiUsageSnapshot({
      homeDir: "/home/test",
      env: { ZAI_API_KEY: sampleZai },
      allowNetwork: true,
      readJson: async (p) => files[p] ?? { kind: "missing" },
      fetcher,
      now: () => Date.parse("2026-12-06T10:00:00Z"),
      bypassCache: true,
    });

    expect(snap.enabled).toBe(true);
    const byId = Object.fromEntries(snap.providers.map((p) => [p.id, p]));
    expect(byId.claude.status).toBe("ok");
    expect(byId.claude.plan).toBe("max");
    expect(byId.claude.windows).toEqual([
      { label: "5h", usedPct: 43, remainingPct: 57, resetsAt: "2026-12-06T12:00:00.000Z" },
      { label: "7d", usedPct: 100, remainingPct: 0, resetsAt: "2026-12-10T00:00:00.000Z" },
    ]);
    expect(byId.codex.status).toBe("ok");
    expect(byId.gemini.status).toBe("unavailable");
    expect(byId.opencode.status).toBe("sign-in");
    expect(byId.zai.status).toBe("ok");
    expect(byId.zai.windows.map((w) => [w.label, w.usedPct])).toEqual([
      ["5h", 28],
      ["Weekly", 64],
    ]);

    const serialized = JSON.stringify(snap);
    expect(serialized).not.toContain(sampleClaude);
    expect(serialized).not.toContain(sampleZai);
    expect(serialized).not.toContain(sampleCodex);
    expect(serialized).not.toContain(sampleEmail);
    expect(serialized).not.toContain("/home/test");
  });

  it("caches within TTL and enforces refresh cooldown", async () => {
    let clock = 1_796_600_000_000;
    let reads = 0;
    const opts = {
      homeDir: "/home/test",
      env: { OS_AI_USAGE_LOCAL_ONLY: "1" },
      readJson: async (): Promise<BoundedFileResult> => { reads += 1; return { kind: "missing" }; },
      now: () => clock,
    };

    const first = await getAiUsageSnapshot(opts);
    expect(first.cached).toBe(false);
    const readsAfterFirst = reads;

    // Within TTL and cooldown: even forceRefresh reuses cache.
    clock += AI_USAGE_REFRESH_COOLDOWN_MS - 1_000;
    const second = await getAiUsageSnapshot({ ...opts, forceRefresh: true });
    expect(second.cached).toBe(true);
    expect(reads).toBe(readsAfterFirst);

    // Past cooldown with forceRefresh: refreshes.
    clock += 2_000;
    const third = await getAiUsageSnapshot({ ...opts, forceRefresh: true });
    expect(third.cached).toBe(false);
    expect(reads).toBeGreaterThan(readsAfterFirst);

    // Past full TTL without forceRefresh: refreshes automatically.
    const readsAfterThird = reads;
    clock += AI_USAGE_CACHE_TTL_MS + 1_000;
    const fourth = await getAiUsageSnapshot(opts);
    expect(fourth.cached).toBe(false);
    expect(reads).toBeGreaterThan(readsAfterThird);
  });

  it("readBoundedJsonFile rejects symlinks, relative paths, and oversized files", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "mso-ai-usage-"));
    try {
      const okFile = path.join(dir, "ok.json");
      writeFileSync(okFile, JSON.stringify({ hello: "world" }), { mode: 0o600 });
      expect(await readBoundedJsonFile(okFile)).toEqual({ kind: "ok", data: { hello: "world" } });

      const linkFile = path.join(dir, "link.json");
      symlinkSync(okFile, linkFile);
      expect(await readBoundedJsonFile(linkFile)).toEqual({ kind: "unavailable" });

      const bigFile = path.join(dir, "big.json");
      writeFileSync(bigFile, "x".repeat(MAX_CREDENTIAL_BYTES + 16), { mode: 0o600 });
      expect(await readBoundedJsonFile(bigFile)).toEqual({ kind: "unavailable" });

      expect(await readBoundedJsonFile("relative.json")).toEqual({ kind: "unavailable" });
      expect(await readBoundedJsonFile(path.join(dir, "missing.json"))).toEqual({ kind: "missing" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
