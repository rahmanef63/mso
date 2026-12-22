import { EventEmitter, once } from "node:events";
import { createConnection } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMsoHttpServer, SERVER_TIMEOUTS } from "./server.mjs";
import { requestUrl } from "./server-request.mjs";
import { logUnhandledRejections } from "./server-shutdown.mjs";

type MsoServer = Server & { drain(graceMs?: number): Promise<void> };
const servers: MsoServer[] = [];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function listen(dispatch: (req: Request) => Promise<Response>, timeouts = {}) {
  const server = createMsoHttpServer({ dispatch, timeouts: { ...SERVER_TIMEOUTS, ...timeouts } }) as MsoServer;
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
  return { server, port: address.port };
}

/** Sends raw bytes and resolves with everything received once the socket closes. */
function raw(port: number, head: string, drip?: { chunk: string; everyMs: number; times: number }) {
  const socket = createConnection(port, "127.0.0.1");
  let text = "";
  socket.on("data", (chunk) => { text += chunk.toString("latin1"); });
  socket.on("error", () => {});
  socket.write(head);
  let sent = 0;
  const timer = drip && setInterval(() => {
    if (++sent > drip.times) clearInterval(timer);
    else socket.write(drip.chunk);
  }, drip.everyMs);
  return new Promise<string>((resolve) => socket.once("close", () => { clearInterval(timer); resolve(text); }));
}

afterEach(() => {
  for (const server of servers.splice(0)) { server.closeAllConnections(); server.close(); }
});

describe("request body deadlines", () => {
  const short = { requestTimeout: 150, bodyIdleTimeout: 150 };
  const read = async (req: Request) => new Response(String((await req.arrayBuffer()).byteLength));

  it("lets a steady large upload run past the ordinary request timeout", async () => {
    const { port } = await listen(read, short);
    const res = await raw(port,
      "POST /api/v1/fs/upload HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Length: 10\r\n\r\n",
      { chunk: "x", everyMs: 40, times: 10 });
    expect(res).toContain("HTTP/1.1 200");
  });

  it("answers 408 when an ordinary body drips or an upload goes silent", async () => {
    const { port } = await listen(read, short);
    const head = (path: string) => `POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Length: 10\r\n\r\nx`;
    expect(await raw(port, head("/api/x"), { chunk: "x", everyMs: 40, times: 8 })).toContain("HTTP/1.1 408");
    expect(await raw(port, head("/api/v1/fs/upload"))).toContain("HTTP/1.1 408");
  });

  it("does not time out a slow handler whose request already arrived", async () => {
    const { port } = await listen(async () => { await wait(400); return new Response("done"); }, short);
    const res = await fetch(`http://127.0.0.1:${port}/api/x`, { method: "POST", body: "abc" });
    expect(res.status).toBe(200);
  });
});

describe("malformed requests and failed responses", () => {
  it("answers 400 with the security baseline for a target that is not a path", async () => {
    const dispatch = vi.fn(async () => new Response("ok"));
    const { port } = await listen(dispatch);
    const res = await raw(port, "GET http://evil.example/ HTTP/1.1\r\nHost: localhost\r\n\r\n");
    expect(res).toContain("HTTP/1.1 400");
    expect(res.toLowerCase()).toContain("x-content-type-options: nosniff");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("accepts only http and https from x-forwarded-proto", () => {
    const url = (proto: string) => requestUrl({ url: "/a", headers: { "x-forwarded-proto": proto } }, "localhost", 1);
    expect(url("https, http")).toBe("https://localhost:1/a");
    expect(url("javascript")).toBe("http://localhost:1/a");
    expect(url("a b")).toBe("http://localhost:1/a");
  });

  it("resets the connection when a body fails midway instead of ending it cleanly", async () => {
    const { port } = await listen(async () => {
      let step = 0;
      return new Response(new ReadableStream({
        async pull(controller) {
          if (step++ === 0) return controller.enqueue(new TextEncoder().encode("part"));
          await wait(30);
          controller.error(new Error("disk"));
        },
      }));
    });
    const res = await fetch(`http://127.0.0.1:${port}/`);
    await expect(res.text()).rejects.toThrow();
  });

  it("serves a response whose headers are immutable", async () => {
    const { port } = await listen(async () => Response.redirect("http://localhost/next", 302));
    const res = await fetch(`http://127.0.0.1:${port}/`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("shutdown", () => {
  it("lets an in-flight request finish and refuses new ones", async () => {
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const { server, port } = await listen(async () => { entered(); await wait(150); return new Response("saved"); });
    const pending = fetch(`http://127.0.0.1:${port}/api/x`, { method: "POST", body: "abc" });
    await started;
    const drained = server.drain(2_000);
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
    expect(await (await pending).text()).toBe("saved");
    await drained;
  });

  it("does not wait for event streams, and gives up on a stuck handler after the grace period", async () => {
    const { server, port } = await listen(async (req) => req.url.endsWith("/sse")
      ? new Response(new ReadableStream({ start() {} }), { headers: { "content-type": "text/event-stream" } })
      : new Promise<Response>(() => {}));
    const stream = await fetch(`http://127.0.0.1:${port}/sse`);
    const body = stream.text().catch(() => "closed");
    const before = Date.now();
    await server.drain(5_000);
    expect(Date.now() - before).toBeLessThan(2_000);
    await body;

    const stuck = await listen(async () => new Promise<Response>(() => {}));
    const pending = fetch(`http://127.0.0.1:${stuck.port}/`).catch(() => "reset");
    await wait(30);
    await stuck.server.drain(60);
    expect(await pending).toBe("reset");
  });

  it("logs an unhandled rejection instead of letting it end the process", () => {
    const target = new EventEmitter();
    const log = vi.fn();
    logUnhandledRejections(target as unknown as NodeJS.Process, log);
    target.emit("unhandledRejection", new Error("boom"));
    expect(String(log.mock.calls[0][1])).toContain("boom");
  });
});
