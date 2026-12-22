// Async static asset serving with immutable caching, ETag/304, precompressed .br/.gz,
// and on-the-fly compression for MSO's zero-Next Web Fetch router.

import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { MsoRequest, MsoResponse } from "./mso-fetch";
import { injectScriptNonces } from "./csp-nonce";
import { rangeResponse } from "./byte-range";

const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".pdf": "application/pdf", ".webm": "video/webm", ".wav": "audio/wav", ".txt": "text/plain; charset=utf-8",
};
const COMPRESSIBLE_EXTS = new Set([".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".svg", ".txt"]);
const COMPRESS_MIN_BYTES = 1024;
const RESERVED_STATIC_PREFIXES = ["/api", "/_next", "/mcp", "/oauth", "/.well-known", "/a2a"];

function acceptsEncoding(header: string, encoding: "br" | "gzip"): boolean {
  for (const part of header.split(",")) {
    const [rawName, ...params] = part.trim().toLowerCase().split(";");
    if (rawName.trim() !== encoding) continue;
    const qParam = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    if (!qParam) return true;
    const q = Number(qParam.slice(2));
    return Number.isFinite(q) && q > 0;
  }
  return false;
}

function formatEtag(size: number, mtimeMs: number, variant: string): string {
  const suffix = variant ? `-${variant}` : "";
  return `W/"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}${suffix}"`;
}

function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === "*") return true;
  const normalize = (value: string) => value.trim().replace(/^W\//, "");
  const expected = normalize(etag);
  return trimmed.split(",").some((token) => normalize(token) === expected);
}

async function openRegularFile(
  filePath: string,
): Promise<{ handle: fs.promises.FileHandle; stat: fs.Stats } | null> {
  let handle: fs.promises.FileHandle;
  try {
    handle = await fs.promises.open(filePath, "r");
  } catch {
    return null;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      await handle.close();
      return null;
    }
    return { handle, stat };
  } catch {
    await handle.close();
    return null;
  }
}

function staticCacheControl(isImmutable: boolean, isHtml: boolean, proxyHasCacheControl: boolean): string | null {
  if (isImmutable) return "public, max-age=31536000, immutable";
  if (isHtml) return proxyHasCacheControl ? null : "no-cache";
  return "public, max-age=300, must-revalidate";
}

/** Files and folders the user opens keep their dots in the app URL (`/editor/home/me/notes.txt`),
 *  so only a page load may receive the app shell. A missing script or image must stay a 404. */
function isPageLoad(req: MsoRequest): boolean {
  const dest = req.headers.get("sec-fetch-dest");
  return dest ? dest === "document" : (req.headers.get("accept") ?? "").includes("text/html");
}

async function compressPayload(payload: Buffer, encoding: "br" | "gzip"): Promise<Buffer> {
  if (encoding === "br") {
    return brotliCompressAsync(payload, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
  }
  return gzipAsync(payload);
}

export async function tryServeStatic(
  rootDir: string,
  req: MsoRequest,
  nonce: string | null,
  proxyHasCacheControl: boolean,
): Promise<Response | null> {
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return null;
  const pathname = req.msoUrl.pathname;
  const lowerPath = pathname.toLowerCase();
  if (RESERVED_STATIC_PREFIXES.some((p) => lowerPath === p || lowerPath.startsWith(`${p}/`))) {
    return null;
  }
  const safeRel = path.posix.normalize(pathname).replace(/^\/+/, "");
  if (safeRel.includes("..")) return null;
  const svelteBuild = path.join(rootDir, "frontend/svelte/build");
  const publicDir = path.join(rootDir, "public");
  const isExtensionedAsset = (safeRel.split("/").pop() ?? "").includes(".");
  const isAppAsset = lowerPath === "/_app" || lowerPath.startsWith("/_app/");
  const isImmutable = lowerPath.startsWith("/_app/immutable/");
  const candidates =
    isAppAsset || (isExtensionedAsset && !isPageLoad(req))
      ? [path.join(svelteBuild, safeRel), path.join(publicDir, safeRel)]
      : [
          path.join(svelteBuild, safeRel),
          path.join(publicDir, safeRel),
          path.join(svelteBuild, safeRel, "index.html"),
          path.join(svelteBuild, "index.html"),
        ];

  const acceptEncoding = req.headers.get("accept-encoding") ?? "";
  const wantsBr = acceptsEncoding(acceptEncoding, "br");
  const wantsGzip = acceptsEncoding(acceptEncoding, "gzip");
  const ifNoneMatch = req.headers.get("if-none-match");

  for (const candidate of candidates) {
    const ext = path.extname(candidate).toLowerCase();
    const isHtml = ext === ".html";
    const isNoncedHtml = isHtml && Boolean(nonce);
    const compressible = COMPRESSIBLE_EXTS.has(ext);
    const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";
    const cacheControl = staticCacheControl(isImmutable, isHtml, proxyHasCacheControl);

    if (compressible && !isNoncedHtml) {
      const preVariants: Array<[string, "br" | "gzip"]> = [];
      if (wantsBr) preVariants.push([`${candidate}.br`, "br"]);
      if (wantsGzip) preVariants.push([`${candidate}.gz`, "gzip"]);
      for (const [prePath, encoding] of preVariants) {
        const opened = await openRegularFile(prePath);
        if (!opened) continue;
        try {
          const etag = formatEtag(opened.stat.size, opened.stat.mtimeMs, encoding);
          const headers = new Headers({
            "content-type": contentType,
            "content-encoding": encoding,
            vary: "Accept-Encoding",
            etag,
          });
          if (cacheControl) headers.set("cache-control", cacheControl);
          if (etagMatches(ifNoneMatch, etag)) return new MsoResponse(null, { status: 304, headers });
          if (method === "HEAD") {
            headers.set("content-length", String(opened.stat.size));
            return new MsoResponse(null, { status: 200, headers });
          }
          const body = await opened.handle.readFile();
          headers.set("content-length", String(body.byteLength));
          return new MsoResponse(new Uint8Array(body), { status: 200, headers });
        } finally {
          await opened.handle.close();
        }
      }
    }

    const opened = await openRegularFile(candidate);
    if (!opened) continue;
    try {
      const dynamicEncoding: "br" | "gzip" | "" =
        compressible && opened.stat.size >= COMPRESS_MIN_BYTES
          ? wantsBr ? "br" : wantsGzip ? "gzip" : ""
          : "";
      const headers = new Headers({ "content-type": contentType });
      if (cacheControl) headers.set("cache-control", cacheControl);
      if (compressible) headers.set("vary", "Accept-Encoding");

      if (!isNoncedHtml) {
        const etag = formatEtag(opened.stat.size, opened.stat.mtimeMs, dynamicEncoding);
        headers.set("etag", etag);
        if (etagMatches(ifNoneMatch, etag)) return new MsoResponse(null, { status: 304, headers });
        if (!compressible) {
          const partial = await rangeResponse(opened.handle, opened.stat.size, headers, req);
          if (partial) return partial;
        }
        if (method === "HEAD" && !dynamicEncoding) {
          headers.set("content-length", String(opened.stat.size));
          return new MsoResponse(null, { status: 200, headers });
        }
      }

      const raw = await opened.handle.readFile();
      let payload: Buffer = isNoncedHtml
        ? Buffer.from(injectScriptNonces(raw.toString("utf8"), nonce!), "utf8")
        : raw;
      const chosenEncoding: "br" | "gzip" | "" =
        compressible && payload.byteLength >= COMPRESS_MIN_BYTES
          ? wantsBr ? "br" : wantsGzip ? "gzip" : ""
          : "";
      if (chosenEncoding) {
        payload = await compressPayload(payload, chosenEncoding);
        headers.set("content-encoding", chosenEncoding);
      }
      headers.set("content-length", String(payload.byteLength));
      if (method === "HEAD") return new MsoResponse(null, { status: 200, headers });
      // Copy into a plain Uint8Array: the DOM BodyInit union rejects Buffer/ArrayBufferLike views.
      return new MsoResponse(new Uint8Array(payload), { status: 200, headers });
    } finally {
      await opened.handle.close();
    }
  }
  return null;
}
