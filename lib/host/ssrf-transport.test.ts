// safeProviderFetch over a real socket. Only the destination is rewired: the literal
// public address never leaves the machine, and everything after connect is production code.
import type { RequestOptions, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type ActualModule = typeof import("node:http");

const target = vi.hoisted(() => ({ port: 0 }));
vi.mock("node:http", async (original) => {
  const actual = await original<ActualModule>();
  return {
    ...actual,
    request: (options: RequestOptions, done: never) =>
      actual.request({ ...options, hostname: "127.0.0.1", port: target.port, lookup: undefined }, done),
  };
});
const { createServer } = await vi.importActual<ActualModule>("node:http");
const { safeProviderFetch } = await import("./ssrf");

let server: Server;
beforeAll(async () => {
  vi.stubEnv("OS_CUSTOM_PROVIDER_ALLOW_INSECURE_HTTP", "1");
  server = createServer((req, res) => {
    const status = Number(req.url!.slice(1));
    res.writeHead(status, { "x-seen": "1" });
    res.end([204, 304].includes(status) ? undefined : "body");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  target.port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const call = (status: number) =>
  safeProviderFetch(`http://1.1.1.1/${status}`, { signal: AbortSignal.timeout(2_000) });

describe("safeProviderFetch response mapping", () => {
  it("streams an ordinary response", async () => {
    const response = await call(200);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-seen")).toBe("1");
    expect(await response.text()).toBe("body");
  });

  // The Response constructor throws for a body on these. That throw happened inside the
  // socket callback, so the caller hung and the exception reached the process.
  it.each([204, 304])("returns a bodyless %i instead of throwing outside the promise", async (status) => {
    const response = await call(status);
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
  });

  it("rejects a status that no Response can represent", async () => {
    await expect(call(700)).rejects.toThrow(/invalid HTTP response/i);
  });
});
