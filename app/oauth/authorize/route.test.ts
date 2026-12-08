import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
}));

vi.mock("./actions", () => ({ approve: mocks.approve }));

const { POST } = await import("./route");

describe("POST /oauth/authorize bounded form reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.approve.mockResolvedValue({
      ok: true,
      redirectTo: "https://client.example/cb?code=mso_code_1&iss=https%3A%2F%2Fmso.example.test",
    });
  });

  it("parses valid urlencoded form submissions through readRequestText and delegates to approve", async () => {
    const body = new URLSearchParams({
      client_id: "chatgpt-client",
      redirect_uri: "https://client.example/cb",
      code_challenge: "challenge",
      code_challenge_method: "S256",
      scope: "read",
    });
    const req = new Request("https://mso.example.test/oauth/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
      body: body.toString(),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mocks.approve).toHaveBeenCalledTimes(1);
    const receivedForm = mocks.approve.mock.calls[0][0] as FormData;
    expect(receivedForm.get("client_id")).toBe("chatgpt-client");
    expect(receivedForm.get("scope")).toBe("read");
    expect(await res.text()).toContain("Authorization approved");
  });

  it("rejects oversized form bodies with 413 without calling approve", async () => {
    const oversized = `state=${"x".repeat(20 * 1024)}`;
    const req = new Request("https://mso.example.test/oauth/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: oversized,
    });
    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(await res.text()).toContain("too large");
  });

  it("rejects non-urlencoded content types with 415", async () => {
    for (const contentType of ["multipart/form-data; boundary=abc", "text/plain", "application/json", ""]) {
      const headers: Record<string, string> = contentType ? { "content-type": contentType } : {};
      const req = new Request("https://mso.example.test/oauth/authorize", {
        method: "POST",
        headers,
        body: "client_id=test",
      });
      const res = await POST(req);
      expect(res.status).toBe(415);
      expect(mocks.approve).not.toHaveBeenCalled();
    }
  });
});
