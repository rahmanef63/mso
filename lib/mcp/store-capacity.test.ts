import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = await fs.mkdtemp(path.join(os.tmpdir(), "mso-mcp-capacity-"));
const FILE = path.join(DIR, "mcp.json");
process.env.OS_MCP_STORE = FILE;

const store = await import("./store");
const { sweepMcpStore } = await import("./store-sweep");
const { readMcpStore } = await import("./store-state");

const RESOURCE = "https://mso.example/mcp";
const grant = (id: string, clientId = "chatgpt-client") => ({
  accessToken: `access-${id}`, refreshToken: `refresh-${id}`, label: "oauth", clientId, scope: "read" as const, resource: RESOURCE, grantId: `grant-${id}`,
});
const rotate = (id: string, clientId = "chatgpt-client") => store.rotateOAuthGrant({
  oldRefreshToken: `refresh-${id}`, accessToken: `access-${id}-2`, refreshToken: `refresh-${id}-2`, label: "oauth", clientId, resource: RESOURCE,
});

beforeEach(() => fs.rm(FILE, { force: true }));
afterAll(() => fs.rm(DIR, { recursive: true, force: true }));

describe("the store never fills up into refusing its owner", () => {
  it("lets a client with a cached id reconnect past the grant limit and retires its oldest grant", async () => {
    await store.storeOAuthGrant(grant("other", "cursor"));
    for (let i = 0; i < 17; i++) await store.storeOAuthGrant(grant(String(i)));
    expect(await store.validateToken("access-16")).not.toBeNull();
    expect(await store.validateToken("access-0")).toBeNull();
    expect(await rotate("0")).toBeNull();
    expect(await rotate("1")).not.toBeNull();
    expect(await rotate("16")).not.toBeNull();
    expect(await rotate("other", "cursor")).not.toBeNull();
  });

  it("never retires another tenant's grants of the same client", async () => {
    await store.storeOAuthGrant(grant("owner"));
    const data = await readMcpStore();
    const [row] = Object.values(data.refreshTokens);
    const tenantBinding = { version: 1, issuer: "fixture", subject: "alice", tenantId: "tenant-a", principalId: "person-a", mappingRevision: 1 } as const;
    for (let i = 0; i < 20; i++) data.refreshTokens[`tenant-${i}`] = { ...row, tenantBinding, grantId: `tenant-${i}`, createdAt: row.createdAt + 1 + i };
    const kept = Object.values(sweepMcpStore(data).refreshTokens);
    expect(kept.filter((refresh) => refresh.tenantBinding)).toHaveLength(16);
    expect(kept.some((refresh) => refresh.grantId === "grant-owner")).toBe(true);
  });

  it("still revokes when rotation history of many grants exceeds the global cap", async () => {
    await store.storeOAuthGrant(grant("live"));
    const data = await readMcpStore();
    const [row] = Object.values(data.refreshTokens);
    for (let family = 0; family < 18; family++) {
      data.refreshTokens[`r${family}`] = { ...row, clientId: `client-${family}`, grantId: `family-${family}` };
      for (let i = 0; i < 250; i++) data.spentRefreshTokens[`s${family}-${i}`] = { grantId: `family-${family}`, clientId: `client-${family}`, resource: RESOURCE, expiresAt: row.expiresAt };
    }
    data.spentRefreshTokens["dead-family"] = { grantId: "gone", clientId: "gone", resource: RESOURCE, expiresAt: row.expiresAt };
    await fs.writeFile(FILE, JSON.stringify(data), { mode: 0o600 });
    const id = (await store.listTokens()).find((token) => token.grantId === "grant-live")!.id;
    expect(await store.revokeToken(id)).toBe(true);
    const after = (await readMcpStore()).spentRefreshTokens;
    expect(Object.keys(after)).toHaveLength(4096);
    expect(after).not.toHaveProperty("dead-family");
    expect(after).toHaveProperty("s17-249");
  });
});
