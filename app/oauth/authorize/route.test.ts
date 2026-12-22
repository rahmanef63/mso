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

describe("/oauth/authorize GET consent hardening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OS_MCP_ENABLED", "1");
    vi.stubEnv("OS_MCP_MAX_SCOPE", "exec");
    vi.stubEnv("OS_PUBLIC_ORIGIN", "https://mso.example.test");
    mocks.offer.mockResolvedValue(null);
    mocks.requireSession.mockResolvedValue(true);
    mocks.getClient.mockResolvedValue({
      name: "ChatGPT",
      redirectUris: ["https://chatgpt.com/connector/oauth/cb"],
      createdAt: Date.now(),
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("defaults consent selection to read even when OS_MCP_MAX_SCOPE allows exec", async () => {
    const res = await GET(new Request(authorizeUrl()));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('value="read" checked');
    expect(html).not.toContain('value="write" checked');
    expect(html).not.toContain('value="exec" checked');
    expect(html).toContain('<div class="host">https://chatgpt.com</div>');
    expect(html).toContain("Dynamically registered client (unverified)");
    expect(html).not.toContain("\u2014");
  });

  it("refuses a response type it cannot honour instead of returning a code", async () => {
    const res = await GET(new Request(authorizeUrl({ response_type: "token" })));
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("unsupported response type");
    expect((await GET(new Request(authorizeUrl({ response_type: "code" })))).status).toBe(200);
  });

  it("separates a read-only session from regular access, including offline requests", async () => {
    mocks.offer.mockResolvedValueOnce({
      proof: "fixture", account: "<owner>", expiresInSeconds: 900, activeUntil: null, project: null,
    });
    const html = await (await GET(new Request(authorizeUrl({ scope: "read write offline_access" })))).text();
    const [session, normal] = html.match(/<form[^>]*>[\s\S]*?<\/form>/g) ?? [];
    expect(session).toContain("Izinkan semua untuk sesi ini");
    expect(session).toContain("&lt;owner&gt;");
    expect(session).toContain('name="scope" value="read"');
    expect(session).toContain('name="offline_access" value="0"');
    expect(session).not.toMatch(/checked|value="(?:write|exec|reuse|revoke)"/);
    expect(normal).toContain('name="offline_access" value="1"');
    expect(normal).not.toContain("session_");
  });

  it("binds reuse and revoke to the displayed active project", async () => {
    mocks.offer.mockResolvedValueOnce({
      proof: "fixture", account: "Laptop", expiresInSeconds: 900, activeUntil: Date.now() + 5_000, project: "demo",
    });
    const html = await (await GET(new Request(authorizeUrl()))).text();
    expect(html).toContain('name="session_project" value="demo"');
    expect(html).toContain("<time datetime=");
    expect(html).toContain("Cabut izin sesi");
    expect(html).toContain("Gunakan izin sesi");
    expect(html).not.toContain("Izinkan semua");
  });

  it("does not display raw client_id as trusted name for unregistered clients", async () => {
    mocks.getClient.mockResolvedValueOnce(null);
    const res = await GET(new Request(authorizeUrl({
      client_id: "Official-MSO-Admin",
      redirect_uri: "https://attacker.example:8443/callback",
    })));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(mocks.offer).not.toHaveBeenCalled();
    expect(html).toContain("<h1>Connect unverified client to your VPS</h1>");
    expect(html).not.toContain("<h1>Connect Official-MSO-Admin to your VPS</h1>");
    expect(html).toContain("Unverified client (not pre-registered)");
    expect(html).toContain("Self-declared client ID: <code>Official-MSO-Admin</code>");
    expect(html).toContain('<div class="host">https://attacker.example:8443</div>');
    expect(html).not.toContain("\u2014");
  });
});

describe("/oauth/authorize POST bounded form reading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OS_MCP_ENABLED", "1");
    vi.stubEnv("OS_PUBLIC_ORIGIN", "https://mso.example.test");
    mocks.approve.mockResolvedValue({
      ok: true,
      redirectTo: "https://chatgpt.com/connector/oauth/cb?code=mso_code_1&state=s",
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it("parses bounded urlencoded form posts and approves cleanly", async () => {
    const body = new URLSearchParams({
      client_id: "mcpc_testclient1234",
      redirect_uri: "https://chatgpt.com/connector/oauth/cb",
      scope: "read",
    }).toString();
    const res = await POST(new Request("https://mso.example.test/oauth/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    }));
    expect(res.status).toBe(200);
    expect(mocks.approve).toHaveBeenCalledTimes(1);
    const form = mocks.approve.mock.calls[0][0] as FormData;
    expect(form.get("client_id")).toBe("mcpc_testclient1234");
    expect(form.get("scope")).toBe("read");
    const html = await res.text();
    expect(html).toContain("Authorization approved");
    expect(html).not.toContain("\u2014");
  });

  it("shows revocation without redirecting to a client or claiming approval", async () => {
    mocks.approve.mockResolvedValueOnce({ ok: true, revoked: true });
    const res = await POST(new Request(authorizeUrl(), { method: "POST", body: new URLSearchParams({ session_approval: "revoke" }) }));
    const html = await res.text();
    expect(html).toContain("Izin sesi dicabut");
    expect(html).not.toMatch(/Authorization approved|http-equiv="refresh"/);
  });

  it("rejects oversized POST bodies via content-length with 413 before approve()", async () => {
    const res = await POST(new Request("https://mso.example.test/oauth/authorize", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "content-length": String(32 * 1024),
      },
      body: "a=" + "x".repeat(32 * 1024),
    }));
    expect(res.status).toBe(413);
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it("rejects oversized chunked POST streams with 413 without exhausting memory", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(20 * 1024).fill(0x61));
        controller.close();
      },
    });
    const res = await POST(new Request("https://mso.example.test/oauth/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: stream,
      duplex: "half",
    } as RequestInit & { duplex: "half" }));
    expect(res.status).toBe(413);
    expect(mocks.approve).not.toHaveBeenCalled();
  });

  it("rejects unsupported content types with 415", async () => {
    const res = await POST(new Request("https://mso.example.test/oauth/authorize", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope: "exec" }),
    }));
    expect(res.status).toBe(415);
    expect(mocks.approve).not.toHaveBeenCalled();
  });
});
