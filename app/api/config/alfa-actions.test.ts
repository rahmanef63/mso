import { beforeEach, expect, it, vi } from "vitest";
import { StaleConnection } from "@/lib/config/alfa-access";
import { MsoRequest } from "@/lib/http/mso-fetch";
import { POST } from "./route";

const mocks = vi.hoisted(() => ({
  session: vi.fn(async (_role: string) => true),
  verify: vi.fn(),
  toggle: vi.fn(),
  write: vi.fn(),
  credentials: vi.fn(),
  demo: false,
}));
vi.mock("@/lib/demo", () => ({ get IS_DEMO() { return mocks.demo; } }));
vi.mock("@/lib/auth/require-session", () => ({ requireSession: mocks.session }));
vi.mock("@/lib/ai/alfa-listing", () => ({ verifyAlfaListing: mocks.verify }));
vi.mock("@/lib/config/store", async importOriginal => ({
  ...(await importOriginal() as typeof import("@/lib/config/store")),
  setAlfaModelEnabled: mocks.toggle,
  hostCredentialStore: mocks.credentials,
  writeConfig: mocks.write,
}));

const revision = "a".repeat(64);
const alfaVerify = { provider: "openai", revision };
const alfaModel = { ref: "openai/gpt-4o", enabled: false, revision };
const request = (body: unknown) =>
  new MsoRequest("http://localhost/api/config", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.demo = false;
});

it("requires the owner before parsing input", async () => {
  mocks.session.mockResolvedValueOnce(false);
  const req = request({ alfaVerify });
  expect((await POST(req)).status).toBe(401);
  expect(mocks.session).toHaveBeenCalledWith("owner");
  expect(req.bodyUsed).toBe(false);
  expect(mocks.verify).not.toHaveBeenCalled();
});

it.each([
  { alfaVerify, alfaModel },
  { alfaVerify, select: false },
  { alfaVerify: { ...alfaVerify, provider: "constructor" } },
  { alfaVerify: { ...alfaVerify, revision: revision.toUpperCase() } },
  { alfaVerify: { ...alfaVerify, extra: true } },
  { alfaModel, apiKey: "fixture" },
  { alfaModel: { ...alfaModel, ref: " openai/gpt-4o" } },
  { alfaModel: { ...alfaModel, ref: "constructor/gpt-4o" } },
  { alfaModel: { ...alfaModel, ref: "openai/../bad" } },
  { alfaModel: { ...alfaModel, enabled: 1 } },
  { alfaModel: { ...alfaModel, revision: revision.slice(1) } },
  { alfaModel: { ...alfaModel, extra: true } },
])("rejects mixed and malformed Alfa operations before mutation ($#)", async body => {
  const response = await POST(request(body));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid request body" });
  expect(mocks.toggle).not.toHaveBeenCalled();
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.credentials).not.toHaveBeenCalled();
  expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps verification and selection separate and returns no account data", async () => {
  mocks.verify.mockResolvedValueOnce({ private: "synthetic" });
  expect(await (await POST(request({ alfaVerify }))).json()).toEqual({ ok: true });
  expect(mocks.verify).toHaveBeenCalledWith("openai", revision);
  expect(mocks.toggle).not.toHaveBeenCalled();
  expect(await (await POST(request({ alfaModel }))).json()).toEqual({ ok: true });
  expect(mocks.toggle).toHaveBeenCalledWith(alfaModel.ref, false, revision);
  expect(mocks.verify).toHaveBeenCalledTimes(1);
  expect(mocks.write).not.toHaveBeenCalled();
});

it("keeps stale account and upstream failures distinct without relaying diagnostics", async () => {
  mocks.toggle.mockRejectedValueOnce(new StaleConnection());
  expect((await POST(request({ alfaModel }))).status).toBe(409);
  mocks.verify.mockRejectedValueOnce(new Error("sensitive fixture detail"));
  const response = await POST(request({ alfaVerify }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "No verified chat models. Check access and try again." });
});

it("does not verify or change model access in demo mode", async () => {
  mocks.demo = true;
  for (const body of [{ alfaVerify }, { alfaModel }]) {
    expect((await POST(request(body))).status).toBe(403);
  }
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.toggle).not.toHaveBeenCalled();
});
