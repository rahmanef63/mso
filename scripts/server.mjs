import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { isIP } from "node:net";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { attachSocketProxy } from "./server-sockets.mjs";
import { requestBodyLimit } from "./server-body-policy.mjs";
import { applyBaselineSecurityHeaders } from "./server-headers.mjs";
import { outgoingHeaders, writeResponseBody } from "./server-response.mjs";
import { guardBodyTime, requestUrl } from "./server-request.mjs";
import { createRequestTracker, drainServer, logUnhandledRejections } from "./server-shutdown.mjs";

export { writeResponseBody };

export const SERVER_TIMEOUTS = Object.freeze({
  headersTimeout: 10_000,
  // Total time for an ordinary body (enforced in server-request.mjs).
  requestTimeout: 15_000,
  // Longest silence allowed on the large upload routes, and their absolute ceiling.
  bodyIdleTimeout: 30_000,
  uploadTimeout: 3_600_000,
  keepAliveTimeout: 5_000,
});

export function ensureDefaultNodeEnv(env = process.env) {
  if (!env.NODE_ENV) env.NODE_ENV = "production";
  return env.NODE_ENV;
}

export function resolveClientIp(incoming, env = process.env) {
  const trusted = Number(env.OS_TRUSTED_PROXY_HOPS ?? "0");
  const raw = incoming.headers?.["x-forwarded-for"];
  const trail = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  if (Number.isInteger(trusted) && trusted >= 1 && trusted <= 16 && trail.length <= 4096) {
    const hops = trail.split(",").map((value) => value.trim());
    const address = hops[hops.length - trusted];
    if (hops.length <= 32 && address && isIP(address)) return address;
  }
  return incoming.socket?.remoteAddress || "unknown";
}

export function createBodySlotTracker({ maxGlobal = 64, maxPerIp = 6 } = {}) {
  let activeGlobal = 0;
  const activeByIp = new Map();
  return {
    acquire(ip) {
      const currentIp = activeByIp.get(ip) ?? 0;
      if (activeGlobal >= maxGlobal || currentIp >= maxPerIp) return null;
      activeGlobal += 1;
      activeByIp.set(ip, currentIp + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        activeGlobal -= 1;
        const next = (activeByIp.get(ip) ?? 1) - 1;
        if (next <= 0) activeByIp.delete(ip);
        else activeByIp.set(ip, next);
      };
    },
    stats() { return { activeGlobal, activeIps: activeByIp.size }; },
  };
}

export function createMsoHttpServer({
  dispatch,
  canonicalHost = "localhost",
  port = 3000,
  bodySlots = createBodySlotTracker(),
  timeouts = SERVER_TIMEOUTS,
}) {
  const tracker = createRequestTracker();
  // node:http has one requestTimeout for all routes, so it carries the upload ceiling.
  const limits = { ...timeouts, requestTimeout: timeouts.uploadTimeout ?? timeouts.requestTimeout };
  const server = createServer({ ...limits, connectionsCheckingInterval: 5_000 }, async (incoming, outgoing) => {
    tracker.add(outgoing);
    const limit = requestBodyLimit(incoming.url);
    const hasBody = Number(incoming.headers["content-length"] ?? 0) > 0 || Boolean(incoming.headers["transfer-encoding"]);
    const reject = (status) => {
      outgoing.once("finish", () => incoming.destroy());
      const headers = applyBaselineSecurityHeaders(new Headers({ connection: "close", "cache-control": "no-store" }));
      outgoing.writeHead(status, Object.fromEntries(headers));
      outgoing.end();
    };
    if (Number(incoming.headers["content-length"] ?? 0) > limit) return reject(413);
    if (hasBody) {
      const release = bodySlots.acquire(resolveClientIp(incoming));
      if (!release) return reject(429);
      incoming.once("end", release);
      incoming.once("close", release);
      outgoing.once("close", release);
      guardBodyTime(incoming, outgoing, timeouts, () => {
        if (outgoing.headersSent) outgoing.destroy();
        else reject(408);
      });
    }

    let size = 0;
    incoming.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) return;
      if (!outgoing.headersSent) reject(413);
      else incoming.destroy();
    });

    try {
      const url = requestUrl(incoming, canonicalHost, port);
      if (!url || incoming.method === "TRACE") return reject(url ? 405 : 400);
      const headers = new Headers();
      for (const [k, v] of Object.entries(incoming.headers)) {
        if (Array.isArray(v)) for (const item of v) headers.append(k, item);
        else if (typeof v === "string") headers.set(k, v);
      }
      const method = incoming.method ?? "GET";
      const body = method === "GET" || method === "HEAD" ? undefined : Readable.toWeb(incoming);
      const client = new AbortController();
      outgoing.once("close", () => {
        if (!outgoing.writableFinished) client.abort();
      });
      const req = new Request(url, { method, headers, body, signal: client.signal, duplex: body ? "half" : undefined });
      const res = await dispatch(req);
      if (outgoing.headersSent || outgoing.destroyed) {
        void res.body?.cancel().catch(() => {});
        return;
      }
      const outHeaders = outgoingHeaders(res);
      outgoing.writeHead(res.status, outHeaders);
      if (String(outHeaders["content-type"] ?? "").includes("text/event-stream")) {
        tracker.ignore(outgoing);
        outgoing.flushHeaders?.();
      }
      if (!res.body || method === "HEAD") {
        if (res.body) void res.body.cancel().catch(() => {});
        outgoing.end();
        return;
      }
      await writeResponseBody(res.body, outgoing);
    } catch (error) {
      if (!incoming.destroyed && !outgoing.destroyed) {
        console.error("[mso-server] unhandled request error:", error instanceof Error ? error.message : "unknown_error");
      }
      // A normal end() here would mark a half-sent body as complete, so a download that
      // failed midway looked successful. Resetting the connection tells the client.
      if (outgoing.headersSent) outgoing.destroy();
      else if (!outgoing.destroyed) reject(502);
    }
  });
  server.headersTimeout = timeouts.headersTimeout;
  server.requestTimeout = limits.requestTimeout;
  server.keepAliveTimeout = timeouts.keepAliveTimeout;
  server.drain = (graceMs) => drainServer(server, tracker, graceMs);
  return server;
}

const isDirectRun = Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
if (isDirectRun) {
  ensureDefaultNodeEnv();
  if (!process.env.NEXT_PUBLIC_COMMIT_SHA || !process.env.NEXT_PUBLIC_BUILD_ID) {
    try {
      const metaPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../frontend/svelte/build/build-meta.json");
      const meta = JSON.parse(readFileSync(metaPath, "utf8"));
      const commitSha = typeof meta.buildSha === "string" && meta.buildSha ? meta.buildSha
        : typeof meta.sha === "string" && meta.sha ? meta.sha
        : "";
      if (!process.env.NEXT_PUBLIC_COMMIT_SHA && commitSha) process.env.NEXT_PUBLIC_COMMIT_SHA = commitSha;
      if (!process.env.NEXT_PUBLIC_BUILD_ID && typeof meta.buildId === "string" && meta.buildId) process.env.NEXT_PUBLIC_BUILD_ID = meta.buildId;
      else if (!process.env.NEXT_PUBLIC_BUILD_ID && commitSha) process.env.NEXT_PUBLIC_BUILD_ID = commitSha;
    } catch { /* fallback to env/dev when build-meta.json is absent */ }
  }

  if (!process.versions.bun) register("./lib/ts-alias-loader.mjs", import.meta.url);
  const { registerServerBootstrap } = await import("../lib/http/server-bootstrap.ts");
  const { dispatchMsoRequest } = await import("../lib/http/router.ts");
  const { MsoRequest } = await import("../lib/http/mso-fetch.ts");
  const { socketPolicy } = await import("../lib/managed-apps/socket-policy.ts");

  const args = process.argv.slice(2);
  const argument = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const hostname = argument("--hostname", process.env.HOSTNAME ?? "0.0.0.0");
  const port = Number(argument("--port", process.env.PORT ?? "3000"));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("invalid runtime port");
  process.env.MSO_SOCKET_POLICY_SECRET = randomBytes(32).toString("hex");
  await registerServerBootstrap();

  const canonicalHost = /^(?:127(?:\.(?:25[0-5]|2[0-4]\d|[01]?\d?\d)){3}|\[::1\]|::1|localhost)$/.test(hostname) ? "localhost" : hostname;
  const server = createMsoHttpServer({ dispatch: dispatchMsoRequest, canonicalHost, port });
  const closeSockets = attachSocketProxy(server, async (request) => {
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([, value]) => typeof value === "string"));
    const host = headers.host;
    if (!host || !request.url?.startsWith("/")) return null;
    return socketPolicy(new MsoRequest(`http://${host}${request.url}`, { headers }));
  });

  server.listen(port, hostname);
  logUnhandledRejections();
  const shutdown = () => { closeSockets(); void server.drain().finally(() => process.exit(0)); };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}
