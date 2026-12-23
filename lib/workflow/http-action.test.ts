// Real sockets and real stores. Only the destination is rewired: the approved public address is
// answered by a local server, so nothing leaves the machine.
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import type { IncomingHttpHeaders, RequestOptions, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuditEntry } from "@/lib/host/audit";

type ActualHttp = typeof import("node:http");
const wire = vi.hoisted(() => ({ port: 0, to: [] as string[] }));
const audits = vi.hoisted(() => [] as unknown[]);
vi.mock("node:https", async () => {
  const http = await vi.importActual<ActualHttp>("node:http");
  return { request: (options: RequestOptions, done: never) => {
    wire.to.push(`${options.protocol}//${options.hostname}`);
    return http.request({ ...options, protocol: "http:", hostname: "127.0.0.1", port: wire.port, lookup: undefined }, done);
  } };
});
vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "10.0.0.5", family: 4 }] }));
vi.mock("@/lib/host/audit", () => ({ audit: async (entry: AuditEntry) => { audits.push(entry); } }));

const directory = await mkdtemp(path.join(os.tmpdir(), "mso-http-action-"));
process.env.OS_AGENT_SESSIONS_DIR = directory;
const store = await import("./http-action-store");
const { runHttpAction, HTTP_ACTION_MAX_RESPONSE } = await import("./http-action-run");
const { parseHttpAction } = await import("./http-action-definition");
const { deleteWorkflowVariable, setWorkflowVariable } = await import("./variables");

const OWNER = "web:owner", SECRET = "fixture-secret-0001", ROTATED = "fixture-secret-0002";
const definition = {
  id: "status_update", origin: "https://1.1.1.1", method: "POST", path: "/api/status",
  header: "OAI-Sites-Authorization", scheme: "none", secret: "STATUS_TOKEN",
  fields: { state: { type: "string", enum: ["up", "down"], required: true }, count: { type: "integer" } },
};
const node = { action: "status_update", payload: { state: "up", count: 2 } };
type Seen = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };
const seen: Seen[] = [];
let reply: (response: ServerResponse) => void, server: Server;

beforeAll(async () => {
  const { createServer } = await vi.importActual<ActualHttp>("node:http");
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    seen.push({ method: request.method, url: request.url, headers: request.headers, body });
    reply(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  wire.port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
});

const approve = async (raw: unknown = definition) => {
  const saved = await store.saveHttpAction(OWNER, raw);
  return store.authorizeHttpAction(OWNER, saved.id, saved.revision);
};
beforeEach(async () => {
  vi.restoreAllMocks();
  seen.length = audits.length = wire.to.length = 0;
  reply = (response) => { response.writeHead(200, { "x-request-id": "req-42" }); response.end(`echo ${SECRET}`); };
  await setWorkflowVariable(OWNER, "STATUS_TOKEN", SECRET, true);
  await approve();
});

const failure = async (config: Record<string, unknown> = node, principal = OWNER): Promise<string> =>
  runHttpAction(principal, config).then(() => { throw new Error("expected a refusal"); }, (error: Error) => {
    expect(error.message).not.toContain(SECRET);
    return error.message;
  });

describe("approved request", () => {
  it("sends exactly the approved request and returns an allowlisted receipt", async () => {
    const receipt = await runHttpAction(OWNER, node);
    expect(receipt).toEqual({ action: "status_update", revision: expect.stringMatching(/^[a-f0-9]{64}$/), ok: true, status: 200, correlationId: "req-42" });
    expect(wire.to).toEqual(["https://1.1.1.1"]);
    expect(seen).toEqual([expect.objectContaining({ method: "POST", url: "/api/status", body: '{"state":"up","count":2}' })]);
    expect(seen[0]!.headers["oai-sites-authorization"]).toBe(SECRET);
    expect(audits).toEqual([expect.objectContaining({ action: "workflow.http_action", actor: OWNER, target: "status_update", ok: true })]);
    expect(JSON.stringify([receipt, audits])).not.toContain(SECRET);
  });

  it("drops a correlation id that echoes the secret", async () => {
    reply = (response) => { response.writeHead(200, { "x-request-id": SECRET }); response.end(); };
    expect(await runHttpAction(OWNER, node)).not.toHaveProperty("correlationId");
  });

  it("keeps only the secret's name in the store and the listing", async () => {
    const files = path.join(directory, ".workflow-http-actions"), [owner] = await readdir(files);
    expect(await readFile(path.join(files, owner!, "actions.json"), "utf8")).not.toContain(SECRET);
    expect(JSON.stringify(await store.listHttpActions(OWNER))).not.toContain(SECRET);
  });
});

describe("refused before anything is sent", () => {
  it.each([
    ["url", { ...node, url: "https://evil.example" }],
    ["path", { ...node, path: "/other" }],
    ["method", { ...node, method: "PUT" }],
    ["unknown field", { ...node, payload: { state: "up", extra: 1 } }],
    ["wrong type", { ...node, payload: { state: "up", count: "2" } }],
    ["value outside enum", { ...node, payload: { state: "sideways" } }],
    ["missing field", { ...node, payload: {} }],
    ["not an object", { ...node, payload: "up" }],
  ])("%s supplied by the caller", async (_name, config) => {
    await failure(config);
    expect(seen).toEqual([]);
  });

  it("another principal", async () => {
    await setWorkflowVariable("web:other", "STATUS_TOKEN", "other-secret-value", true);
    expect(await failure(node, "web:other")).toBe("http action not found");
    expect(seen).toEqual([]);
  });

  it("a revoked or deleted grant, and a changed definition", async () => {
    await store.revokeHttpAction(OWNER, "status_update");
    expect(await failure()).toBe("http action is not authorized");
    const { revision } = await approve();
    const changed = await store.saveHttpAction(OWNER, { ...definition, path: "/api/other" });
    expect(changed.authorized).toBe(false);
    expect(await failure()).toBe("http action is not authorized");
    await expect(store.authorizeHttpAction(OWNER, "status_update", revision)).rejects.toThrow("review it");
    await store.deleteHttpAction(OWNER, "status_update");
    expect(await failure()).toBe("http action not found");
    expect(seen).toEqual([]);
  });

  it("a deleted secret, or one no longer marked secret", async () => {
    await deleteWorkflowVariable(OWNER, "STATUS_TOKEN");
    expect(await failure()).toContain("secret is missing");
    await setWorkflowVariable(OWNER, "STATUS_TOKEN", SECRET, false);
    expect(await failure()).toContain("secret is missing");
    expect(seen).toEqual([]);
  });

  it("a name that resolves to a private address", async () => {
    await approve({ ...definition, origin: "https://status.example.com" });
    expect(await failure()).toBe("http action status_update failed: destination_refused. Nothing was sent.");
    expect(seen).toEqual([]);
  });
});

it("uses a rotated secret on the next run", async () => {
  await runHttpAction(OWNER, node);
  await setWorkflowVariable(OWNER, "STATUS_TOKEN", ROTATED, true);
  await runHttpAction(OWNER, node);
  expect(seen.map((row) => row.headers["oai-sites-authorization"])).toEqual([SECRET, ROTATED]);
});

describe("failures after sending", () => {
  it("does not follow a redirect", async () => {
    reply = (response) => { response.writeHead(307, { location: "https://evil.example/" }); response.end(); };
    expect(await failure()).toMatch(/redirect_refused, status 307.*was sent/);
    expect(seen).toHaveLength(1);
  });

  it("reports an upstream error without its body", async () => {
    reply = (response) => { response.writeHead(500); response.end(`bad token ${SECRET}`); };
    expect(await failure()).toBe("http action status_update failed: http_status, status 500. The request was sent, so check the service before running it again.");
    expect(audits).toEqual([expect.objectContaining({ ok: false, detail: "http_status" })]);
  });

  it("stops reading a response over the limit", async () => {
    reply = (response) => { response.writeHead(200); response.end(Buffer.alloc(HTTP_ACTION_MAX_RESPONSE + 1)); };
    expect(await failure()).toContain("response_too_large, status 200");
  });

  it.each(["before headers", "during the body"])("times out %s", async (when) => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(150));
    reply = (response) => { if (when === "during the body") { response.writeHead(200); response.write("x"); } };
    expect(await failure()).toMatch(/timeout.*was sent/);
  });
});

describe("definition", () => {
  it.each([
    [{ origin: "http://1.1.1.1" }], [{ origin: "https://127.0.0.1" }], [{ origin: "https://10.0.0.1" }], [{ origin: "https://a.example/x" }],
    [{ origin: "https://user:pw@a.example" }], [{ path: "/a/../b" }], [{ path: "/a?b=1" }], [{ path: "//evil.example\\@x" }], [{ method: "GET" }],
    [{ header: "Host" }], [{ header: "Content-Type" }], [{ header: "X\r\nY" }], [{ scheme: "Basic" }], [{ secret: "lower" }],
    [{ value: "a secret pasted by mistake" }], [{ fields: { state: { type: "object" } } }], [{ fields: { constructor: { type: "string" } } }],
  ])("rejects %j", (patch) => {
    expect(() => parseHttpAction({ ...definition, ...patch })).toThrow();
  });

  it("refuses plain HTTP even where providers may use it", () => {
    vi.stubEnv("OS_CUSTOM_PROVIDER_ALLOW_INSECURE_HTTP", "1");
    expect(() => parseHttpAction({ ...definition, origin: "http://1.1.1.1" })).toThrow("https");
    vi.unstubAllEnvs();
  });
});
