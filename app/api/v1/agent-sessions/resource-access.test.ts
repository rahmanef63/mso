import { expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";

const state = vi.hoisted(() => ({ getSessionContext: vi.fn(), listOwnerResources: vi.fn(), readOwnerResource: vi.fn() }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: state.getSessionContext }));
vi.mock("@/lib/agent/resource-explorer", () => ({
  listOwnerResources: state.listOwnerResources, readOwnerResource: state.readOwnerResource,
}));

const { GET } = await import("./route");
const endpoint = "http://localhost/api/v1/agent-sessions?view=resources";

it("restricts metadata and binary reads to a live Owner device", async () => {
  for (const role of [null, "viewer", "operator"]) {
    state.getSessionContext.mockResolvedValue(role ? { role, session: { device_id: role } } : null);
    expect((await GET(new MsoRequest(endpoint))).status).toBe(403);
    expect((await GET(new MsoRequest(endpoint + "&artifact=fiction"))).status).toBe(403);
  }
  expect(state.listOwnerResources).not.toHaveBeenCalled();
  expect(state.readOwnerResource).not.toHaveBeenCalled();

  state.getSessionContext.mockResolvedValue({ role: "owner", session: { device_id: "fixture-owner" } });
  state.listOwnerResources.mockResolvedValue({ resources: [], unavailableSources: 0 });
  const list = await GET(new MsoRequest(endpoint + "&q=sample"));
  expect(list.status).toBe(200);
  expect(list.headers.get("cache-control")).toContain("no-store");
  expect(await list.json()).toMatchObject({ resources: [] });

  state.readOwnerResource.mockResolvedValue({ entry: { kind: "report", mimeType: "application/json", filename: "fixture.json" }, bytes: Buffer.from('{"ok":true}') });
  const download = await GET(new MsoRequest(endpoint + "&session=fixture&artifact=result"));
  expect(download.headers.get("content-disposition")).toBe('attachment; filename="fixture.json"');
  expect(download.headers.get("x-content-type-options")).toBe("nosniff");
  const preview = await GET(new MsoRequest(endpoint + "&session=fixture&artifact=result&mode=preview"));
  expect(await preview.json()).toEqual({ text: '{"ok":true}', truncated: false });
});
