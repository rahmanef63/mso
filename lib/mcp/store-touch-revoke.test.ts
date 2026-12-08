import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-mcp-touch-revoke-"));
process.env.OS_MCP_STORE = path.join(dir, "mcp.json");

const store = await import("./store");

beforeEach(async () => {
  await store.flushTokenTouches().catch(() => undefined);
  await fs.rm(process.env.OS_MCP_STORE!, { force: true });
});

afterAll(async () => {
  await store.flushTokenTouches().catch(() => undefined);
  await fs.rm(dir, { recursive: true, force: true });
});

async function mint(token: string, scope: "read" | "write" | "exec" = "read") {
  await store.storeToken(token, { label: `tok:${token}`, clientId: "c1", scope });
}

describe("MCP store revoke exactness and buffered lastUsedAt", () => {
  it("rejects partial ID prefixes and non-16-hex inputs on revoke", async () => {
    await mint("tok-prefix-guard");
    const listed = (await store.listTokens())[0];
    const invalidIds = [
      "",
      listed.id.slice(0, 1),
      listed.id.slice(0, 8),
      listed.id.slice(0, 15),
      `${listed.id}0`,
      listed.id.toUpperCase(),
      "z".repeat(16),
    ];
    for (const badId of invalidIds) {
      expect(await store.revokeToken(badId), `expected reject for ${JSON.stringify(badId)}`).toBe(false);
    }
    expect(await store.validateToken("tok-prefix-guard")).not.toBeNull();
    expect(await store.revokeToken(listed.id)).toBe(true);
    expect(await store.validateToken("tok-prefix-guard")).toBeNull();
  });

  it("batches lastUsedAt touches in memory and flushes on explicit writes or flushTokenTouches", async () => {
    await mint("tok-batched");
    const live = (await store.validateToken("tok-batched"))!;
    const beforeRaw = await fs.readFile(process.env.OS_MCP_STORE!, "utf8");
    expect(JSON.parse(beforeRaw).tokens[live.hash].lastUsedAt).toBeUndefined();

    await store.touchToken(live.hash);
    await store.touchToken(live.hash);
    const afterTouchRaw = await fs.readFile(process.env.OS_MCP_STORE!, "utf8");
    expect(afterTouchRaw).toBe(beforeRaw);
    expect((await store.listTokens())[0].lastUsedAt).toBeTypeOf("number");
    expect((await store.validateToken("tok-batched"))?.lastUsedAt).toBeTypeOf("number");

    await store.flushTokenTouches();
    const afterFlush = JSON.parse(await fs.readFile(process.env.OS_MCP_STORE!, "utf8"));
    expect(afterFlush.tokens[live.hash].lastUsedAt).toBeTypeOf("number");

    await store.touchToken(live.hash);
    await store.storeCode("merge-code", {
      clientId: "c1",
      redirectUri: "https://chatgpt.com/cb",
      codeChallenge: "chal",
      scope: "read",
      expiresAt: Date.now() + 60_000,
    });
    const afterExplicitWrite = JSON.parse(await fs.readFile(process.env.OS_MCP_STORE!, "utf8"));
    expect(afterExplicitWrite.tokens[live.hash].lastUsedAt).toBeGreaterThanOrEqual(afterFlush.tokens[live.hash].lastUsedAt);
  });

  it("flushes buffered lastUsedAt touches automatically after the 60s interval", async () => {
    await mint("tok-timer");
    const live = (await store.validateToken("tok-timer"))!;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await store.touchToken(live.hash);
      const beforeFlush = JSON.parse(await fs.readFile(process.env.OS_MCP_STORE!, "utf8"));
      expect(beforeFlush.tokens[live.hash].lastUsedAt).toBeUndefined();

      await vi.advanceTimersByTimeAsync(60_000);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(async () => {
      const afterTimer = JSON.parse(await fs.readFile(process.env.OS_MCP_STORE!, "utf8"));
      expect(afterTimer.tokens[live.hash].lastUsedAt).toBeTypeOf("number");
    });
  });
});
