import assert from "node:assert/strict";
import fc from "fast-check";
import { it } from "vitest";
import { connectionIdentity, expireCatalog, readCatalogPage } from "./project-mcp-cache";

const opts = { seed: 52406, numRuns: 100 };
const server = (account: string, cacheScope: string) => ({
  name: "demo", transport: "http" as const, url: "https://example.invalid/mcp",
  headers: {}, oauthConfigured: false, cacheScope, integration: { connection: "primary", user: account },
});
const page = (hash: string) => ({ tools: [], hash });

it("deduplicates only matching in-flight authorized reads, even when account or project changes", async () => {
  await fc.assert(fc.asyncProperty(fc.string({ minLength: 1, maxLength: 16 }), fc.integer({ min: 2, max: 12 }), async (user, n) => {
    const keys = [
      connectionIdentity(server(user, "project-A/demo"), ["read"]),
      connectionIdentity(server(user + "-other", "project-A/demo"), ["read"]),
      connectionIdentity(server(user, "project-B/demo"), ["read"]),
      connectionIdentity(server(user, "project-A/demo"), []),
    ];
    assert.equal(new Set(keys).size, keys.length);
    for (const key of keys) expireCatalog(key);
    let loads = 0;
    try {
      const reads = keys.flatMap((key, i) => Array.from({ length: n }, async () => {
        const value = await readCatalogPage(key, undefined, false, async () => {
          loads++;
          await Promise.resolve();
          return page(String(i));
        });
        assert.equal(value.page.hash, String(i));
      }));
      await Promise.all(reads);
      assert.equal(loads, keys.length);
      const refreshed = await readCatalogPage(keys[0], undefined, true, async () => page("updated"));
      assert.equal(refreshed.cached, false);
      for (const [i, key] of keys.entries()) {
        const cached = await readCatalogPage(key, undefined, false, async () => assert.fail("unexpected fetch"));
        assert.equal(cached.page.hash, i === 0 ? "updated" : String(i));
      }
    } finally {
      for (const key of keys) expireCatalog(key);
    }
  }), opts);
});

it("rejects stale completions after refresh and never replaces newer data", async () => {
  await fc.assert(fc.asyncProperty(fc.string(), fc.boolean(), async (identity, succeed) => {
    const key = connectionIdentity(server(identity, "project-A"), ["read"]);
    expireCatalog(key);
    let end!: () => void;
    const old = readCatalogPage(key, undefined, false, () => new Promise((resolve, reject) => {
      end = () => succeed ? resolve(page("old")) : reject(new Error("expired"));
    }));
    await readCatalogPage(key, undefined, true, async () => page("new"));
    end();
    await assert.rejects(old, /changed|expired/);
    const result = await readCatalogPage(key, undefined, false, async () => assert.fail("unexpected fetch"));
    assert.equal(result.page.hash, "new");
    expireCatalog(key);
  }), opts);
});
