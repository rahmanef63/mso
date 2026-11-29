import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/server.mjs seeds NEXT_PUBLIC_COMMIT_SHA and NEXT_PUBLIC_BUILD_ID from
// frontend/svelte/build/build-meta.json at startup. Two producers write that file with
// different key spellings (public-assets.mjs: sha/buildSha/buildId, the install scripts:
// buildSha/buildId), so a rename on either side silently blanked /api/health.
//
// The mapping statements are read out of the real server source instead of copied, so
// this test fails if the block is changed without keeping the contract.
const SERVER = new URL("./server.mjs", import.meta.url);
const source = readFileSync(SERVER, "utf8");
const blockStart = source.indexOf("const commitSha =");
const blockEnd = source.indexOf("} catch { /* fallback to env/dev", blockStart);
const LOADER = blockStart >= 0 && blockEnd > blockStart ? source.slice(blockStart, blockEnd) : "";
const resolveEnv = new Function("meta", LOADER) as (meta: Record<string, unknown>) => void;

const KEYS = ["NEXT_PUBLIC_COMMIT_SHA", "NEXT_PUBLIC_BUILD_ID"];
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
});

afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const seen = () => ({
  commitSha: process.env.NEXT_PUBLIC_COMMIT_SHA,
  buildId: process.env.NEXT_PUBLIC_BUILD_ID,
});

describe("server build-meta contract", () => {
  it("reads the loader block out of scripts/server.mjs", () => {
    expect(LOADER).toContain("meta.buildSha");
    expect(LOADER).toContain("meta.sha");
    expect(LOADER).toContain("meta.buildId");
  });

  it("accepts the public-assets spelling (sha plus buildSha and buildId)", () => {
    resolveEnv({
      sha: "abc123456789",
      buildSha: "abc123456789",
      buildId: "abc123456789",
      mode: "production",
      builtAt: "2026-11-29T00:00:00.000Z",
      assets: [],
    });
    expect(seen()).toEqual({ commitSha: "abc123456789", buildId: "abc123456789" });
  });

  it("accepts the install spelling (buildSha and buildId only)", () => {
    resolveEnv({ buildSha: "def987654321", buildId: "def987654321" });
    expect(seen()).toEqual({ commitSha: "def987654321", buildId: "def987654321" });
  });

  it("falls back to sha alone so a sha-only file does not blank the build identity", () => {
    resolveEnv({ sha: "fed111222333" });
    expect(seen()).toEqual({ commitSha: "fed111222333", buildId: "fed111222333" });
  });

  it("never overwrites an explicit environment value", () => {
    process.env.NEXT_PUBLIC_COMMIT_SHA = "env-sha";
    process.env.NEXT_PUBLIC_BUILD_ID = "env-build";
    resolveEnv({ sha: "file-sha", buildSha: "file-sha", buildId: "file-build" });
    expect(seen()).toEqual({ commitSha: "env-sha", buildId: "env-build" });
  });
});
