import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  getClient: vi.fn(),
  approve: vi.fn(),
  offer: vi.fn(),
}));

vi.mock("@/lib/auth/require-session", () => ({ requireSession: mocks.requireSession }));
vi.mock("@/lib/mcp/store", () => ({
  getClient: mocks.getClient,
  isAutoRegisterableClientId: (id: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) && !/^(manual:|pat:|mso_)/.test(id),
}));
vi.mock("./session-consent", () => ({ sessionConsentOffer: mocks.offer }));
vi.mock("./actions", () => ({ approve: mocks.approve }));

const { GET, POST } = await import("./route");

function authorizeUrl(params: Record<string, string> = {}) {
  const qs = new URLSearchParams({
    client_id: "mcpc_testclient1234",
    redirect_uri: "https://chatgpt.com/connector/oauth/cb",
    code_challenge: "challenge-value",
    code_challenge_method: "S256",
    resource: "https://mso.example.test/mcp",
    state: "state-123",
    ...params,
  });
  return `https://mso.example.test/oauth/authorize?${qs.toString()}`;
}

describe("/oauth/authorize issuer without OS_PUBLIC_ORIGIN", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OS_MCP_ENABLED", "1");
    vi.stubEnv("OS_PUBLIC_ORIGIN", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    vi.stubEnv("APP_URL", "");
    mocks.offer.mockResolvedValue(null);
    mocks.requireSession.mockResolvedValue(true);
    mocks.getClient.mockResolvedValue({ name: "ChatGPT", redirectUris: ["https://chatgpt.com/connector/oauth/cb"], createdAt: Date.now() });
    mocks.approve.mockResolvedValue({ ok: true, redirectTo: "https://chatgpt.com/connector/oauth/cb?code=c&state=s" });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("binds consent to the request Host and ignores a client-supplied x-forwarded-host", async () => {
    const res = await GET(new Request(authorizeUrl(), { headers: { host: "mso.example.test", "x-forwarded-host": "attacker.example" } }));
    const html = await res.text();
    expect(html).not.toContain("attacker.example");
    expect(html).toContain("https://mso.example.test");
  });

  it("passes the route's own origin to approve() so the action never reads forwarded headers", async () => {
    await POST(new Request("https://mso.example.test/oauth/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", host: "mso.example.test", "x-forwarded-host": "attacker.example" },
      body: new URLSearchParams({ client_id: "mcpc_testclient1234", scope: "read" }).toString(),
    }));
    expect(mocks.approve).toHaveBeenCalledTimes(1);
    expect(mocks.approve.mock.calls[0][1]).toBe("https://mso.example.test");
  });
});
