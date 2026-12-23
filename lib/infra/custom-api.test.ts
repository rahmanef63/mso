import type { IncomingHttpHeaders, RequestOptions, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type ActualHttp = typeof import("node:http");
const wire = vi.hoisted(() => ({ port: 0 }));
vi.mock("node:https", async () => {
  const http = await vi.importActual<ActualHttp>("node:http");
  return { request: (options: RequestOptions, done: never) => http.request({ ...options, protocol: "http:", hostname: "127.0.0.1", port: wire.port, lookup: undefined }, done) };
});
vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "1.1.1.1", family: 4 }] }));

import { doctorCustomApi, sendCustomApi } from "./custom-api";
import { customApiUrl } from "./custom-api-config";
import { normalizeInfraValues } from "./catalog";

const KEY = "fixture-key-0001", values = { baseUrl: "https://api.example.com/v1", apiKey: KEY, headerName: "xi-api-key" };
const seen: { method?: string; url?: string; headers: IncomingHttpHeaders; body: string }[] = [];
let reply: { status: number; type: string; body: string; location?: string }, server: Server;

beforeAll(async () => {
  const { createServer } = await vi.importActual<ActualHttp>("node:http");
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    seen.push({ method: request.method, url: request.url, headers: request.headers, body });
    response.writeHead(reply.status, { "content-type": reply.type, ...(reply.location ? { location: reply.location } : {}) }).end(reply.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  wire.port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.close(); });
beforeEach(() => { seen.length = 0; reply = { status: 200, type: "application/json", body: JSON.stringify({ voices: 2, echo: KEY }) }; });

describe("custom API requests", () => {
  it("sends the key in its header and removes it from the answer", async () => {
    const result = await sendCustomApi(values, { path: "/voices", query: { page_size: 10 } });
    expect(result).toEqual({ status: 200, ok: true, contentType: "application/json", truncated: false, body: { voices: 2, echo: "[redacted]" } });
    expect(seen[0]).toMatchObject({ method: "GET", url: "/v1/voices?page_size=10" });
    expect(seen[0].headers["xi-api-key"]).toBe(KEY);
    await sendCustomApi({ ...values, headerName: "" }, { path: "/voices" });
    expect(seen[1].headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it("sends only the methods its owner allows", async () => {
    await expect(sendCustomApi(values, { method: "POST", path: "/voices", body: { a: 1 } })).rejects.toThrow("api_method_not_allowed");
    await sendCustomApi({ ...values, allowedMethods: "GET,POST" }, { method: "post", path: "/voices", body: { a: 1 } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "POST", body: '{"a":1}' });
  });

  it("never leaves the saved address", () => {
    for (const path of ["//evil.example.com", "/../admin", "/a/../../admin", "/%2e%2e/admin", "/a%2fb", "/a\\b", "/a?x=1", "/a#b", "voices", "https://evil.example.com/", 7]) {
      expect(() => customApiUrl(values.baseUrl, path), String(path)).toThrow("invalid_api_path");
    }
    expect(customApiUrl("https://api.example.com", "/users/a@b.c").href).toBe("https://api.example.com/users/a@b.c");
  });

  it("does not follow a redirect with the key", async () => {
    reply = { status: 302, type: "text/plain", body: "", location: "https://evil.example.com/" };
    await sendCustomApi(values, { path: "/voices" }).catch(() => undefined);
    expect(seen).toHaveLength(1);
  });

  it("cuts a large answer short", async () => {
    reply = { status: 200, type: "text/plain", body: "x".repeat(300 * 1024) };
    const result = await sendCustomApi(values, { path: "/voices" });
    expect(result.truncated).toBe(true);
    expect(String(result.body)).toHaveLength(256 * 1024);
  });

  it("verifies only through the owner's test path", async () => {
    expect(await doctorCustomApi(values)).toBeNull();
    expect(await doctorCustomApi({ ...values, testPath: "/me" })).toContain("HTTP 200");
    reply.status = 401;
    await expect(doctorCustomApi({ ...values, testPath: "/me" })).rejects.toThrow("HTTP 401");
  });

  it("refuses unsafe settings", () => {
    const save = (raw: Record<string, string>) => () => normalizeInfraValues("custom-api", raw);
    expect(save({ baseUrl: "http://api.example.com" })).toThrow();
    expect(save({ baseUrl: "https://user:pass@api.example.com" })).toThrow();
    expect(save({ headerName: "Host" })).toThrow();
    expect(save({ headerName: "Cookie" })).toThrow();
    expect(save({ allowedMethods: "GET,TRACE" })).toThrow();
    expect(save({ scheme: "Basic" })).toThrow();
    expect(save({ baseUrl: "https://api.example.com/v1/", scheme: "bearer", allowedMethods: "get, post" })()).toEqual({ baseUrl: "https://api.example.com/v1", scheme: "Bearer", allowedMethods: "GET,POST" });
  });
});
