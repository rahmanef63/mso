import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = path.join(os.tmpdir(), `mso-mcp-grant-revoke-${process.pid}`);
process.env.OS_MCP_STORE = path.join(DIR, "mcp.json");

const store = await import("./store");

const GRANT = { clientId: "client-s", scope: "write" as const, resource: "https://mso.example/mcp" };

beforeEach(async () => {
  await fs.rm(DIR, { recursive: true, force: true });
});
afterAll(async () => {
  await fs.rm(DIR, { recursive: true, force: true });
});

describe("a grant outlives its access record", () => {
  it("stays listable and revocable after the access record expires", async () => {
    // The access record lives one hour, the refresh token ninety days, and
    // revokeToken() finds a grant THROUGH its access record. Sweeping the expired
    // access record on the next mutation deleted the only handle an admin had:
    // listTokens() showed nothing, revokeToken() returned false, and the refresh
    // token kept minting. A 90-day credential with no off switch is the finding.
    await store.storeOAuthGrant({ ...GRANT, accessToken: "sweep-access", refreshToken: "sweep-refresh", label: "oauth", grantId: "grant-sweep" });

    // Age the access record past its TTL exactly as an hour does, then run any
    // other mutation: every mutation opens with sweepMcpStore().
    const file = process.env.OS_MCP_STORE!;
    const onDisk = JSON.parse(await fs.readFile(file, "utf8"));
    for (const rec of Object.values(onDisk.tokens) as Array<{ expiresAt: number }>) rec.expiresAt = Date.now() - 1;
    await fs.writeFile(file, JSON.stringify(onDisk));
    await store.storeCode("sweep-unrelated", { clientId: "client-s", redirectUri: "https://chatgpt.com/cb", codeChallenge: "c", scope: "read", expiresAt: Date.now() + 60_000 });

    const row = (await store.listTokens()).find((token) => token.grantId === "grant-sweep");
    expect(row?.status).toBe("expired");
    expect(await store.revokeToken(row!.id)).toBe(true);
    await expect(store.rotateOAuthGrant({ oldRefreshToken: "sweep-refresh", accessToken: "sweep-after", refreshToken: "sweep-after-r", label: "oauth", clientId: "client-s", resource: "https://mso.example/mcp" })).resolves.toBeNull();
  });

  it("collapses rotations to one tombstone per grant", async () => {
    // Each rotation leaves its own expired access record. Keeping them all would
    // grow the store by one row per hour per grant for no added reach.
    // Each rotation leaves its own expired access record. Keeping them all would
    // grow the store by one row per hour per grant for no added reach. Rotation is
    // rate limited to one per 30s per grant, so one rotation is what a test can do;
    // two expired records collapsing to one is the property.
    await store.storeOAuthGrant({ ...GRANT, accessToken: "collapse-1", refreshToken: "collapse-r1", label: "oauth", grantId: "grant-collapse" });
    await store.rotateOAuthGrant({ oldRefreshToken: "collapse-r1", accessToken: "collapse-2", refreshToken: "collapse-r2", label: "oauth", clientId: "client-s", resource: "https://mso.example/mcp" });

    const file = process.env.OS_MCP_STORE!;
    const onDisk = JSON.parse(await fs.readFile(file, "utf8"));
    for (const rec of Object.values(onDisk.tokens) as Array<{ expiresAt: number }>) rec.expiresAt = Date.now() - 1;
    await fs.writeFile(file, JSON.stringify(onDisk));
    await store.storeCode("collapse-unrelated", { clientId: "client-s", redirectUri: "https://chatgpt.com/cb", codeChallenge: "c", scope: "read", expiresAt: Date.now() + 60_000 });
    const rows = (await store.listTokens()).filter((token) => token.grantId === "grant-collapse");
    expect(rows).toHaveLength(1);
  });
});
