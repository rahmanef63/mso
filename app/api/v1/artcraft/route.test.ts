import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ allow: true, role: "owner" as "viewer" | "operator" | "owner" }));

vi.mock("@/lib/agent/server", () => ({
  verifyAuth: vi.fn(async (_req?: Request, minRole?: string) => {
    if (!authState.allow) return false;
    if (minRole === "owner" && authState.role !== "owner") return false;
    return true;
  }),
}));
vi.mock("@/lib/auth/require-session", () => ({ getSessionActor: vi.fn(async () => "dev:test") }));
vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn(async () => undefined) }));

const { GET: getCatalog } = await import("./route");
const { GET: getPreview } = await import("./preview/route");
const { GET: getArtifact } = await import("./preview/artifact/route");
const { POST: postInstall } = await import("./install/route");

let tmpDir: string;

beforeEach(async () => {
  authState.allow = true;
  authState.role = "owner";
  tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-ac-http-")));
  await fs.writeFile(path.join(tmpDir, "demo.csv"), "k,v\nx,1\ny,2\n");
  vi.stubEnv("OS_FS_READ_ROOTS", tmpDir);
  vi.stubEnv("OS_FS_WRITE_ROOTS", tmpDir);
  vi.stubEnv("MSO_ARTCRAFT_DIR", path.join(tmpDir, "ac"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe("/api/v1/artcraft HTTP routes", () => {
  it("fails closed when unauthenticated and requires owner for install", async () => {
    authState.allow = false;
    expect((await getCatalog(new Request("https://mso.local/api/v1/artcraft"))).status).toBe(401);
    authState.allow = true;
    authState.role = "operator";
    expect((await postInstall(new Request("https://mso.local/api/v1/artcraft/install", { method: "POST", body: "{}" }))).status).toBe(403);
  });

  it("returns 20-app catalog and scoped pure-code preview with cross-project artifact isolation", async () => {
    const catRes = await getCatalog(new Request("https://mso.local/api/v1/artcraft"));
    expect(catRes.status).toBe(200);
    const catBody = (await catRes.json()) as { totalApps: number; memory: { idleArtcraftPids: number[] } };
    expect(catBody.totalApps).toBe(20);

    const csvPath = path.join(tmpDir, "demo.csv");
    const prevRes = await getPreview(new Request(`https://mso.local/api/v1/artcraft/preview?path=${encodeURIComponent(csvPath)}&tenantId=tA&projectId=pA`));
    expect(prevRes.status).toBe(200);
    const prev = (await prevRes.json()) as { cacheKey: string; kind: string; cached: boolean; table?: { totalRows: number } };
    expect(prev.kind).toBe("table");
    expect(prev.table?.totalRows).toBe(2);

    const hitRes = await getPreview(new Request(`https://mso.local/api/v1/artcraft/preview?path=${encodeURIComponent(csvPath)}&tenantId=tA&projectId=pA`));
    expect(((await hitRes.json()) as { cached: boolean }).cached).toBe(true);

    const crossArtifact = await getArtifact(
      new Request(`https://mso.local/api/v1/artcraft/preview/artifact?tenantId=tA&projectId=pB&key=${prev.cacheKey}&file=preview.json`),
    );
    expect(crossArtifact.status).toBe(404);
  });
});
