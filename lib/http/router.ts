// File-system Web Fetch router for MSO (app/**/route.ts + proxy.ts + frontend/svelte/build).
// Replaces Next.js App Router runtime with zero framework overhead.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { applyMiddlewareOverrides, MsoRequest, MsoResponse } from "./mso-fetch";
import { runWithRequestHeaders } from "./request-headers";
import { onRequestError } from "./server-bootstrap";
import { injectScriptNonces } from "./csp-nonce";
import { tryServeStatic } from "./static-assets";
import { copyProxyResponseHeaders, upstreamResponseHeaders } from "./upstream-headers";
import { proxy } from "../../proxy";

export { injectScriptNonces };

type RouteHandler = (
  req: MsoRequest,
  ctx: { params: Promise<Record<string, string | string[] | undefined>> },
) => Promise<Response> | Response;

const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
type RouteModule = Partial<Record<typeof methods[number], RouteHandler>>;

function routeHandler(mod: RouteModule, method: keyof RouteModule) {
  return mod[method] ?? (method === "HEAD" ? mod.GET : undefined);
}

type CompiledRoute = {
  pattern: string;
  filePath: string;
  score: number;
  regex: RegExp;
  extract: (match: RegExpExecArray) => Record<string, string | string[] | undefined>;
  mod?: RouteModule;
};

function scanRouteFiles(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) scanRouteFiles(full, out);
    else if (entry.isFile() && entry.name === "route.ts") out.push(full);
  }
  return out;
}

export function compileRoutePattern(appRoot: string, filePath: string): CompiledRoute {
  const rel = path.relative(appRoot, path.dirname(filePath)).replace(/\\/g, "/");
  const segments = rel ? rel.split("/") : [];
  let regexStr = "^";
  let score = 0;
  const extractors: Array<(m: RegExpExecArray, idx: number) => [string, string | string[] | undefined]> = [];

  for (const seg of segments) {
    if (seg.startsWith("[[...") && seg.endsWith("]]")) {
      const name = seg.slice(5, -2);
      regexStr += "(?:/(.*))?";
      score += 1;
      extractors.push((m, i) => [name, m[i] ? m[i].split("/").map(decodeURIComponent) : undefined]);
    } else if (seg.startsWith("[...") && seg.endsWith("]")) {
      const name = seg.slice(4, -1);
      regexStr += "/(.+)";
      score += 2;
      extractors.push((m, i) => [name, m[i] ? m[i].split("/").map(decodeURIComponent) : []]);
    } else if (seg.startsWith("[") && seg.endsWith("]")) {
      const name = seg.slice(1, -1);
      regexStr += "/([^/]+)";
      score += 10;
      extractors.push((m, i) => [name, decodeURIComponent(m[i] ?? "")]);
    } else {
      const escaped = seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      regexStr += `/${escaped}`;
      score += 100;
    }
  }
  regexStr += "/?$";
  const regex = new RegExp(regexStr === "^/?$" ? "^/$" : regexStr);
  return {
    pattern: "/" + rel,
    filePath,
    score,
    regex,
    extract(match) {
      const params: Record<string, string | string[] | undefined> = {};
      extractors.forEach((fn, idx) => {
        const [k, v] = fn(match, idx + 1);
        params[k] = v;
      });
      return params;
    },
  };
}

let cachedRoutes: { appRoot: string; routes: CompiledRoute[] } | undefined;

export function getCompiledRoutes(rootDir = process.cwd()): CompiledRoute[] {
  const appRoot = path.resolve(rootDir, "app");
  if (cachedRoutes?.appRoot === appRoot) return cachedRoutes.routes;
  const routes = scanRouteFiles(appRoot)
    .map((f) => compileRoutePattern(appRoot, f))
    .sort((a, b) => b.score - a.score || b.pattern.length - a.pattern.length);
  cachedRoutes = { appRoot, routes };
  return routes;
}

export async function dispatchMsoRequest(rawReq: Request, rootDir = process.cwd()): Promise<Response> {
  let req = rawReq instanceof MsoRequest ? rawReq : new MsoRequest(rawReq.url, rawReq);
  const proxyRes = await proxy(req);
  const rewrite = proxyRes.headers.get("x-mso-rewrite");
  const isNext = proxyRes.headers.get("x-mso-next") === "1";

  if (!rewrite && !isNext) return proxyRes;

  const overriddenHeaders = applyMiddlewareOverrides(req.headers, proxyRes);
  const init = {
    method: req.method,
    headers: overriddenHeaders,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    duplex: "half",
    signal: rawReq.signal,
  };
  const destUrl = rewrite ? new URL(rewrite, req.msoUrl) : undefined;
  if (destUrl && destUrl.origin !== req.msoUrl.origin) {
    const upstream = await fetch(destUrl, { ...init, redirect: "manual" });
    const resHeaders = upstreamResponseHeaders(upstream);
    copyProxyResponseHeaders(resHeaders, proxyRes);
    return new MsoResponse(upstream.body, { status: upstream.status, headers: resHeaders });
  }
  req = new MsoRequest(destUrl ?? req.url, init);
  // Generated by app/api/sw, but a worker must be served from the origin root.
  if (req.msoUrl.pathname === "/sw.js" && (req.method === "GET" || req.method === "HEAD")) {
    req = new MsoRequest(new URL("/api/sw", req.msoUrl), init);
  }

  const pathname = req.msoUrl.pathname;
  for (const route of getCompiledRoutes(rootDir)) {
    const match = route.regex.exec(pathname);
    if (!match) continue;
    const mod = route.mod ??= (await import(pathToFileURL(route.filePath).href)) as RouteModule;
    const handler = routeHandler(mod, req.method.toUpperCase() as keyof RouteModule);
    if (!handler) {
      const allow = methods.filter((method) => routeHandler(mod, method)).join(", ");
      return MsoResponse.json({ error: "Method Not Allowed" }, { status: 405, headers: { allow } });
    }
    let extracted: ReturnType<CompiledRoute["extract"]>;
    try {
      extracted = route.extract(match);
    } catch {
      return MsoResponse.json({ error: "malformed_path" }, { status: 400 });
    }
    try {
      const params = Promise.resolve(extracted);
      const res = await runWithRequestHeaders(req.headers, () => handler(req, { params }));
      copyProxyResponseHeaders(res.headers, proxyRes);
      return res;
    } catch (err) {
      await onRequestError(err, { path: pathname, method: req.method });
      return MsoResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
  }

  const staticRes = await tryServeStatic(
    rootDir,
    req,
    overriddenHeaders.get("x-nonce"),
    proxyRes.headers.has("cache-control"),
  );
  if (staticRes) {
    copyProxyResponseHeaders(staticRes.headers, proxyRes);
    return staticRes;
  }
  // A miss must not be cached: Cloudflare stores the 404 with its own Browser Cache
  // TTL, and the next probe then reads it as "Retrieved from Cache" (ZAP 10050).
  const miss = new MsoResponse("Not Found", {
    status: 404,
    headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });
  copyProxyResponseHeaders(miss.headers, proxyRes);
  return miss;
}
