import { afterEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import http, { type Server } from "node:http";
import { Writable } from "node:stream";
import {
  SERVER_TIMEOUTS,
  createBodySlotTracker,
  createMsoHttpServer,
  ensureDefaultNodeEnv,
  resolveClientIp,
  writeResponseBody,
} from "./server.mjs";

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    }),
  );
});

describe("server.mjs hardening & backpressure", () => {
  it("defaults NODE_ENV to production when unset without overwriting explicit values", () => {
    const unsetEnv: Record<string, string | undefined> = {};
    expect(ensureDefaultNodeEnv(unsetEnv)).toBe("production");
    expect(unsetEnv.NODE_ENV).toBe("production");

    const devEnv: Record<string, string | undefined> = { NODE_ENV: "development" };
    expect(ensureDefaultNodeEnv(devEnv)).toBe("development");
  });

  it("configures short body and header deadlines, with a separate ceiling for uploads", () => {
    expect(SERVER_TIMEOUTS.requestTimeout).toBeLessThanOrEqual(30_000);
    expect(SERVER_TIMEOUTS.headersTimeout).toBeLessThanOrEqual(SERVER_TIMEOUTS.requestTimeout);
    const server = createMsoHttpServer({ dispatch: async () => new Response("ok") });
    // One node:http value covers all routes, so it is the upload ceiling. The short
    // per-route body deadlines are proven in server-lifecycle.test.ts.
    expect(server.requestTimeout).toBe(SERVER_TIMEOUTS.uploadTimeout);
    expect(SERVER_TIMEOUTS.bodyIdleTimeout).toBeLessThanOrEqual(30_000);
    expect(server.headersTimeout).toBe(SERVER_TIMEOUTS.headersTimeout);
  });

  it("resolves client IP safely from socket unless OS_TRUSTED_PROXY_HOPS is configured", () => {
    const req = {
      headers: { "x-forwarded-for": "198.51.100.7, 10.0.0.1" },
      socket: { remoteAddress: "127.0.0.1" },
    };
    expect(resolveClientIp(req, {})).toBe("127.0.0.1");
    expect(resolveClientIp(req, { OS_TRUSTED_PROXY_HOPS: "1" })).toBe("10.0.0.1");
    expect(resolveClientIp(req, { OS_TRUSTED_PROXY_HOPS: "2" })).toBe("198.51.100.7");
  });

  it("isolates per-IP body slots so one slow IP cannot starve other clients", () => {
    const tracker = createBodySlotTracker({ maxGlobal: 10, maxPerIp: 2 });
    const a1 = tracker.acquire("198.51.100.1");
    const a2 = tracker.acquire("198.51.100.1");
    expect(a1).not.toBeNull();
    expect(a2).not.toBeNull();
    expect(tracker.acquire("198.51.100.1")).toBeNull();

    // A second IP still gets body slots for login/writes.
    const b1 = tracker.acquire("198.51.100.2");
    expect(b1).not.toBeNull();

    // Releasing is idempotent and frees map entries.
    a1!();
    a1!();
    a2!();
    b1!();
    expect(tracker.stats()).toEqual({ activeGlobal: 0, activeIps: 0 });
  });

  it("returns 429 to a saturated IP while still serving another IP over HTTP", async () => {
    const prevHops = process.env.OS_TRUSTED_PROXY_HOPS;
    process.env.OS_TRUSTED_PROXY_HOPS = "1";
    try {
      const server = createMsoHttpServer({
        dispatch: async (req: Request) => new Response(await req.text(), { status: 200 }),
        bodySlots: createBodySlotTracker({ maxGlobal: 8, maxPerIp: 1 }),
      });
      servers.push(server);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const port = (server.address() as { port: number }).port;

      // Hold 1 slow POST body open from IP A.
      const slow = http.request({
        host: "127.0.0.1",
        port,
        method: "POST",
        path: "/api/auth/login",
        headers: { "content-length": "100", "x-forwarded-for": "198.51.100.10" },
      });
      slow.on("error", () => {});
      slow.write("partial");
      await new Promise((resolve) => setTimeout(resolve, 40));

      // Second concurrent POST from IP A is rejected with 429.
      const blocked = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.10" },
        body: "second",
      });
      expect(blocked.status).toBe(429);

      // Concurrent POST from IP B succeeds without starvation.
      const allowed = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.20" },
        body: "hello",
      });
      expect(allowed.status).toBe(200);
      expect(await allowed.text()).toBe("hello");

      const slowClosed = new Promise<void>((resolve) => slow.once("close", () => resolve()));
      slow.destroy();
      await slowClosed;
    } finally {
      if (prevHops === undefined) delete process.env.OS_TRUSTED_PROXY_HOPS;
      else process.env.OS_TRUSTED_PROXY_HOPS = prevHops;
    }
  });

  it("pauses reading the response body on backpressure until drain fires", async () => {
    let pulls = 0;
    const pendingCallbacks: Array<() => void> = [];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls <= 4) controller.enqueue(new Uint8Array(1024).fill(pulls));
        else controller.close();
      },
    });
    const received: number[] = [];
    const slowOutgoing = new Writable({
      highWaterMark: 512,
      write(chunk, _enc, cb) {
        received.push(chunk.length);
        pendingCallbacks.push(() => cb());
      },
    });

    const writing = writeResponseBody(body, slowOutgoing);
    await new Promise((resolve) => setTimeout(resolve, 25));
    // Only the initial chunk should have been written while backpressured (waiting for drain).
    expect(received.length).toBe(1);
    const pullsWhilePaused = pulls;
    expect(pullsWhilePaused).toBeLessThanOrEqual(2);

    while (received.length < 4) {
      pendingCallbacks.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    while (pendingCallbacks.length > 0) pendingCallbacks.shift()?.();
    await writing;
    expect(received).toEqual([1024, 1024, 1024, 1024]);
  });

  it("cancels the upstream body stream immediately when outgoing closes early", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(64));
      },
      cancel() {
        cancelled = true;
      },
    });
    const outgoing = new Writable({
      highWaterMark: 16,
      write(_chunk, _enc, _cb) {
        // Never invokes callback so writeResponseBody awaits drain.
      },
    });

    const writing = writeResponseBody(body, outgoing);
    await new Promise((resolve) => setTimeout(resolve, 15));
    outgoing.destroy();
    await writing;
    expect(cancelled).toBe(true);
  });

  it("authorizes WebSocket upgrades in-process without loopback POSTs", () => {
    const source = readFileSync(new URL("./server.mjs", import.meta.url), "utf8");
    expect(source).toContain("socketPolicy(");
    expect(source).not.toContain("/api/internal/socket-policy");
  });
});
