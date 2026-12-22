import { afterEach, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { WorkflowGraphStoreCache, type CachedGraphStore } from "./graph-store-cache";

let root = "";
afterEach(async () => { if (root) await fs.rm(root, { recursive: true, force: true }); });

it("never caches an old snapshot under the identity of a store replaced during the read", async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-graph-cache-race-"));
  const owner = "a".repeat(64), target = path.join(root, "graphs.json");
  const store = (principal: string): CachedGraphStore => ({ version: 2, owner, principal, graphs: [] });
  const replace = async (principal: string) => {
    await fs.writeFile(`${target}.tmp`, JSON.stringify(store(principal)), { mode: 0o600 });
    await fs.rename(`${target}.tmp`, target);
  };
  const parse = async () => JSON.parse(await fs.readFile(target, "utf8")) as CachedGraphStore;
  const cache = new WorkflowGraphStoreCache();
  await replace("old");
  const first = await cache.readStore(root, owner, "", target, 4096, async () => {
    const parsed = await parse();
    await replace("new");
    return parsed;
  });
  expect(first.principal).toBe("old");
  // A locked read-modify-write starting from a stale hit would silently erase the other writer's graphs.
  expect((await cache.readStore(root, owner, "", target, 4096, parse)).principal).toBe("new");
});
