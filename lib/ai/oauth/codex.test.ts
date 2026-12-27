import { afterEach, describe, it, expect, vi } from "vitest";
import { codexModels, decodeAccountId, ensureFreshCodex } from "./codex";

describe("decodeAccountId", () => {
  it("reads chatgpt_account_id from the token JWT payload", () => {
    const payload = { "https://api.openai.com/auth": { chatgpt_account_id: "acct_123" } };
    const seg = Buffer.from(JSON.stringify(payload)).toString("base64url");
    expect(decodeAccountId(`header.${seg}.sig`)).toBe("acct_123");
  });

  it("returns undefined on a malformed / empty token", () => {
    expect(decodeAccountId("not-a-jwt")).toBeUndefined();
    expect(decodeAccountId("")).toBeUndefined();
  });
});

const jwt = (account: unknown, exp?: number) => {
  const payload = { "https://api.openai.com/auth": { chatgpt_account_id: account }, exp };
  return "header." + Buffer.from(JSON.stringify(payload)).toString("base64url") + ".sig";
};
const stored = () => ({ kind: "oauth" as const, access: jwt("acct_123"), accountId: "acct_123",
  refresh: "synthetic-rotation", expires: Date.now() + 300_000 });

afterEach(() => vi.unstubAllGlobals());

it("sends only the bound bearer and fixed public headers to the models endpoint", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ models: [
    "first", { slug: "second" }, { id: "third" }, { id: "hidden", visibility: "hide" }, null, {},
  ] })).mockResolvedValueOnce(Response.json({ data: [{ id: "alternate" }] }));
  vi.stubGlobal("fetch", fetch);
  const bundle = stored();
  expect(await codexModels(bundle)).toEqual(["first", "second", "third"]);
  expect(await codexModels(bundle)).toEqual(["alternate"]);
  for (const [url, init] of fetch.mock.calls) {
    expect(url).toBe("https://chatgpt.com/backend-api/codex/models?client_version=1.0.0");
    expect(init).toEqual({ redirect: "error", signal: expect.any(AbortSignal), headers: {
      authorization: "Bearer " + bundle.access, accept: "application/json", originator: "codex_cli_rs",
    } });
  }
});

it("rejects expired, malformed, unbound and cross-account credentials without a request", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const patch of [
    { access: "" }, { access: "opaque" }, { access: jwt("account_B") }, { access: jwt("acct_123", 1) },
    { access: jwt("acct_123") + "\r\nBad: value" }, { expires: Date.now() - 1 }, { expires: NaN },
    { accountId: undefined }, { accountId: "" }, { accountId: " acct_123" },
    { access: jwt(123), accountId: "123" }, { access: jwt("a\r\nb"), accountId: "a\r\nb" },
    { access: jwt("x".repeat(129)), accountId: "x".repeat(129) },
  ]) expect(await codexModels({ ...stored(), ...patch })).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

it("does not fall back to another destination after a listing failure", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response("", { status: 403 }))
    .mockResolvedValueOnce(new Response("invalid")).mockResolvedValueOnce(Response.json({ data: {} }))
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError")).mockRejectedValueOnce(new TypeError("redirect"));
  vi.stubGlobal("fetch", fetch);
  for (let i = 0; i < 5; ++i) expect(await codexModels(stored())).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(5);
});

it("rejects account changes or missing claims on refresh and retains same-account rotation", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const stale = { ...stored(), expires: 1 };
  for (const access_token of [undefined, "opaque", jwt("other"), jwt("acct_123", 1)]) {
    fetch.mockResolvedValueOnce(Response.json({ access_token }));
    await expect(ensureFreshCodex(stale)).rejects.toThrow();
  }
  fetch.mockResolvedValueOnce(Response.json({ access_token: jwt("acct_123"), refresh_token: "synthetic-new" }));
  expect(await ensureFreshCodex(stale)).toMatchObject({ accountId: "acct_123", refresh: "synthetic-new" });
  expect(fetch.mock.calls.every(([url, init]) =>
    url === "https://auth.openai.com/oauth/token" && init.redirect === "error")).toBe(true);
});

it("binds legacy refreshes only when the new token has a valid account claim", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const legacy = { ...stored(), expires: 1, accountId: undefined };
  for (const access_token of ["opaque", jwt("acct_123", 1), jwt(null)]) {
    fetch.mockResolvedValueOnce(Response.json({ access_token }));
    await expect(ensureFreshCodex(legacy)).rejects.toThrow("invalid refreshed account");
  }
  fetch.mockResolvedValueOnce(Response.json({ access_token: jwt("acct_123") }));
  expect(await ensureFreshCodex(legacy)).toMatchObject({ accountId: "acct_123", refresh: legacy.refresh });
});
