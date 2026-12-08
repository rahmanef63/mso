import { afterEach, describe, expect, it, vi } from "vitest";

function reqWith(headers: Record<string, string>): Request {
  return new Request("https://mso.example.test/mcp", { headers });
}

describe("clientIp untrusted proxy warning", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("warns once per process when forwarded headers arrive with OS_TRUSTED_PROXY_HOPS unset", async () => {
    vi.resetModules();
    vi.stubEnv("OS_TRUSTED_PROXY_HOPS", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { clientIp } = await import("./request-ip");

    expect(clientIp(reqWith({ "x-forwarded-for": "203.0.113.10" }))).toBe("unknown");
    expect(clientIp(reqWith({ "x-forwarded-for": "203.0.113.11" }))).toBe("unknown");
    expect(clientIp(reqWith({ "cf-connecting-ip": "203.0.113.12" }))).toBe("unknown");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("OS_TRUSTED_PROXY_HOPS");
  });

  it("does not warn when no forwarded headers are present or when trusted hops are configured", async () => {
    vi.resetModules();
    vi.stubEnv("OS_TRUSTED_PROXY_HOPS", "0");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { clientIp } = await import("./request-ip");

    expect(clientIp(reqWith({}))).toBe("unknown");
    expect(warn).not.toHaveBeenCalled();

    vi.stubEnv("OS_TRUSTED_PROXY_HOPS", "1");
    expect(clientIp(reqWith({ "x-forwarded-for": "203.0.113.10" }))).toBe("203.0.113.10");
    expect(warn).not.toHaveBeenCalled();
  });
});
