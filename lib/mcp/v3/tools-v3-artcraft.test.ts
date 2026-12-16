import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatch } from "@/lib/mcp/dispatch";
import { V3_TOOLS } from "@/lib/mcp/v3/catalog";

let tmpDir: string;
let artcraftDir: string;

beforeEach(async () => {
  tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-ac-int-")));
  artcraftDir = path.join(tmpDir, "artcraft-data");
  await fs.writeFile(path.join(tmpDir, "data.csv"), "a,b,c\n1,2,3\n4,5,6\n");
  await fs.writeFile(
    path.join(tmpDir, "bad.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><rect width="10" height="10"/></svg>',
  );
  vi.stubEnv("OS_FS_READ_ROOTS", tmpDir);
  vi.stubEnv("OS_FS_WRITE_ROOTS", tmpDir);
  vi.stubEnv("MSO_ARTCRAFT_DIR", artcraftDir);
  vi.stubEnv("MSO_MCP_CATALOG_MODE", "v3");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

function parseToolJson(resp: Record<string, unknown>): Record<string, unknown> {
  const result = resp.result as { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
  const text = result?.content?.[0]?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

describe("ArtCraft MCP V3 integration", () => {
  it("preserves the 20-tool public MCP V3 catalog limit and exposes ArtCraft actions on mso_apps", () => {
    expect(V3_TOOLS).toHaveLength(20);
    const apps = V3_TOOLS.find((t) => t.name === "mso_apps");
    const names = Object.keys(apps?.actions ?? {});
    for (const act of [
      "artcraft.list",
      "artcraft.capabilities",
      "artcraft.install",
      "artcraft.execute",
      "artcraft.status",
      "artcraft.cancel",
      "artcraft.preview",
    ]) expect(names).toContain(act);
  });

  it("lists all 20 apps and routes pure-code CSV/SVG without spawning ArtCraft", async () => {
    const listResp = await dispatch(
      { id: 1, method: "tools/call", params: { name: "mso_apps", arguments: { action: "artcraft.list" } } },
      "read",
      "mcp:test",
    );
    const listData = parseToolJson(listResp).data as { totalApps: number; apps: Array<{ id: string }> };
    expect(listData.totalApps).toBe(20);
    expect(listData.apps).toHaveLength(20);

    const capResp = await dispatch(
      {
        id: 2,
        method: "tools/call",
        params: { name: "mso_apps", arguments: { action: "artcraft.capabilities", artcraft_action: "preview", path: path.join(tmpDir, "data.csv") } },
      },
      "read",
      "mcp:test",
    );
    const capData = parseToolJson(capResp).data as { decision: { engine: string; appId: string | null } };
    expect(capData.decision.engine).toBe("pure-code");
    expect(capData.decision.appId).toBeNull();

    const prevResp = await dispatch(
      {
        id: 3,
        method: "tools/call",
        params: {
          name: "mso_apps",
          arguments: { action: "artcraft.preview", path: path.join(tmpDir, "bad.svg"), project_id: "proj-1", tenant_id: "ten-1" },
        },
      },
      "read",
      "mcp:test",
    );
    const prevData = parseToolJson(prevResp).data as { kind: string; engine: string; sanitizedSvg?: string; cached: boolean };
    expect(prevData.engine).toBe("pure-code");
    expect(prevData.kind).toBe("svg");
    expect(prevData.sanitizedSvg).not.toContain("<script");
    expect(prevData.sanitizedSvg).not.toContain("onload");

    // Second preview call hits persistent cache
    const hitResp = await dispatch(
      {
        id: 4,
        method: "tools/call",
        params: {
          name: "mso_apps",
          arguments: { action: "artcraft.preview", path: path.join(tmpDir, "bad.svg"), project_id: "proj-1", tenant_id: "ten-1" },
        },
      },
      "read",
      "mcp:test",
    );
    const hitData = parseToolJson(hitResp).data as { cached: boolean };
    expect(hitData.cached).toBe(true);
  });

  it("enforces least-privilege scopes on artcraft.preview(generate), execute, and install", async () => {
    const deniedGen = await dispatch(
      {
        id: 5,
        method: "tools/call",
        params: { name: "mso_apps", arguments: { action: "artcraft.preview", path: path.join(tmpDir, "data.csv"), generate: true } },
      },
      "read",
      "mcp:read-only",
    );
    expect((deniedGen.result as { isError?: boolean }).isError).toBe(true);

    const deniedExec = await dispatch(
      {
        id: 6,
        method: "tools/call",
        params: { name: "mso_apps", arguments: { action: "artcraft.execute", artcraft_action: "inspect", path: path.join(tmpDir, "data.csv") } },
      },
      "read",
      "mcp:read-only",
    );
    expect((deniedExec.result as { isError?: boolean }).isError).toBe(true);

    const deniedInstall = await dispatch(
      {
        id: 7,
        method: "tools/call",
        params: { name: "mso_apps", arguments: { action: "artcraft.install", app_id: "photocraft" } },
      },
      "write",
      "mcp:writer",
    );
    expect((deniedInstall.result as { isError?: boolean }).isError).toBe(true);
  });
});
