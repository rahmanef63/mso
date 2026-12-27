import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";
import { requireSession } from "@/lib/auth/require-session";
import { handleGetModels } from "./handler";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/require-session", () => ({ requireSession: vi.fn() }));
vi.mock("@/lib/demo", () => ({ IS_DEMO: false }));
vi.mock("@/lib/models", () => ({ listModels: vi.fn() }));
vi.mock("@/lib/config/store", () => ({
  readConfig: (...args: unknown[]) => read(...args),
  safeProviderId: vi.fn(),
  commitCodexRefresh: vi.fn(),
}));

function config(accountId: string) {
  const claims = { "https://api.openai.com/auth": { chatgpt_account_id: accountId } };
  const access = "header." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".sig";
  const token = { kind: "oauth", access, accountId, expires: Date.now() + 600_000, refresh: "unused" };
  return { oauthTokens: { "openai-codex": token } };
}

const getter = () => handleGetModels(new MsoRequest(
  "http://localhost/api/models?provider=openai-codex&tenant=other&accountId=other&baseUrl=https://invalid.example",
  { headers: { authorization: "Bearer client", "x-tenant": "other" } },
));

describe("Codex model discovery request boundary", () => {
  const outbound = vi.fn();
  beforeEach(() => {
    vi.mocked(requireSession).mockReset().mockResolvedValue(true);
    vi.stubGlobal("fetch", outbound.mockReset());
    read.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uses only the authorized owner snapshot and a fixed provider request", async () => {
    const owner = config("owner_a");
    read.mockResolvedValue(owner);
    outbound.mockResolvedValue(Response.json({ models: ["enabled", { id: "disabled", visibility: "hide" }] }));
    const result = await getter();
    expect(await result.json()).toEqual({ models: [{
      ref: "openai-codex/enabled", provider: "openai-codex", id: "enabled",
      name: "enabled", free: false, agentReady: true,
    }] });
    expect(requireSession).toHaveBeenCalledWith("owner");
    expect(read.mock.calls).toEqual([[undefined, true], [undefined, true], [undefined, true]]);
    expect(outbound).toHaveBeenCalledTimes(1);
    const [input, init] = outbound.mock.calls[0];
    const req = new Request(input, init);
    expect(req.url).toBe("https://chatgpt.com/backend-api/codex/models?client_version=1.0.0");
    expect(req.method).toBe("GET");
    expect(req.credentials).toBe("omit");
    expect(req.cache).toBe("no-store");
    expect(req.redirect).toBe("error");
    expect(req.body).toBeNull();
    expect(Object.fromEntries(req.headers)).toEqual({
      authorization: "Bearer " + owner.oauthTokens["openai-codex"].access,
      accept: "application/json", originator: "codex_cli_rs",
    });
  });

  it("does not open the store or issue a request without the owner role", async () => {
    vi.mocked(requireSession).mockResolvedValue(false);
    expect((await getter()).status).toBe(401);
    expect(read).not.toHaveBeenCalled();
    expect(outbound).not.toHaveBeenCalled();
  });

  it("fails closed before send on account switch, custom shadowing or unreadable credentials", async () => {
    const owner = config("owner_a");
    read.mockResolvedValueOnce(owner).mockResolvedValueOnce(config("owner_b"))
      .mockResolvedValueOnce({ ...owner, customProviders: { "openai-codex": { baseUrl: "https://invalid.example" } } })
      .mockRejectedValueOnce(new Error("private store detail"));
    for (let i = 0; i < 3; i++) expect(await (await getter()).json()).toEqual({ models: [] });
    expect(outbound).not.toHaveBeenCalled();
  });

  it("drops an old listing if the active account changes while awaiting its response", async () => {
    read.mockResolvedValue(config("owner_a"));
    outbound.mockImplementationOnce(async () => {
      read.mockResolvedValue(config("owner_b"));
      return Response.json({ data: ["old-account-only"] });
    });
    expect(await (await getter()).json()).toEqual({ models: [] });
    expect(outbound).toHaveBeenCalledTimes(1);
  });
});
