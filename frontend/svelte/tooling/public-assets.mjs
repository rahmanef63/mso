import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

export const PUBLIC_ASSET_ENTRIES = [
  "wallpapers",
  "app-icons",
  "brand",
  "demo-media",
  "icon.svg",
  "icon-maskable.svg",
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
];

const RESERVED_PREFIXES = ["/api", "/_next", "/mcp", "/oauth", "/.well-known", "/a2a"];

export const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".pdf": "application/pdf",
  ".webm": "video/webm",
  ".wav": "audio/wav",
  ".txt": "text/plain; charset=utf-8",
};

function isReservedPath(pathname) {
  const lower = pathname.toLowerCase();
  return RESERVED_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`));
}

function resolveSafeFile(baseDir, rawPathname) {
  const pathname = rawPathname.split("?")[0] ?? "/";
  if (!pathname.startsWith("/") || pathname.includes("\0") || pathname.includes("\\")) return null;
  const decoded = decodeURIComponent(pathname);
  const rel = path.posix.normalize(decoded).replace(/^\/+/, "");
  if (!rel || rel.includes("..")) return null;
  const root = path.resolve(baseDir);
  const candidate = path.resolve(root, rel);
  if (!candidate.startsWith(root + path.sep)) return null;
  return candidate;
}

function collectRelativeFiles(dir, prefix = "", out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    // Docs that describe an asset bundle are not part of it, and shipping them would
    // put author notes on the public origin.
    if (entry.isFile() && /\.md$/i.test(entry.name)) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectRelativeFiles(full, rel, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function readGitHead(cwd) {
  return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  });
}

/** @param {{MSO_BUILD_SHA?: string, VERCEL_GIT_COMMIT_SHA?: string, GITHUB_SHA?: string, NEXT_PUBLIC_COMMIT_SHA?: string}} [env] */
export function resolveBuildSha(repoRoot, env = {
  MSO_BUILD_SHA: process.env.MSO_BUILD_SHA,
  VERCEL_GIT_COMMIT_SHA: process.env.VERCEL_GIT_COMMIT_SHA,
  GITHUB_SHA: process.env.GITHUB_SHA,
  NEXT_PUBLIC_COMMIT_SHA: process.env.NEXT_PUBLIC_COMMIT_SHA,
}, runGit = readGitHead) {
  const valid = (value) => /^[a-f0-9]{7,40}$/i.test(value?.trim() ?? "");
  const sha = [env.MSO_BUILD_SHA, env.VERCEL_GIT_COMMIT_SHA, env.GITHUB_SHA].find(valid);
  if (sha) return sha.trim().slice(0, 12);
  try {
    return runGit(repoRoot).trim();
  } catch {
    // The updater builds a Git archive and forwards its commit using the historical key.
    const archived = env.NEXT_PUBLIC_COMMIT_SHA;
    return valid(archived) ? archived.trim().slice(0, 12) : "dev";
  }
}

function isFsError(err, code) {
  return Boolean(err && typeof err === "object" && "code" in err && err.code === code);
}

export function syncPublicAssets(publicDir, buildDir, meta = {}) {
  mkdirSync(buildDir, { recursive: true });
  const copied = [];
  for (const entry of PUBLIC_ASSET_ENTRIES) {
    const src = path.join(publicDir, entry);
    const dst = path.join(buildDir, entry);
    try {
      // Copy the tree without documentation files, and without listing them:
      // build-meta.json must describe exactly what shipped.
      cpSync(src, dst, {
        recursive: true,
        force: true,
        filter: (source) => !/\.md$/i.test(String(source)),
      });
    } catch (err) {
      if (isFsError(err, "ENOENT")) continue;
      throw err;
    }
    try {
      const entries = readdirSync(dst, { withFileTypes: true });
      for (const child of entries) {
        if (child.isFile() && /\.md$/i.test(child.name)) continue;
        const rel = `${entry}/${child.name}`;
        const full = path.join(dst, child.name);
        if (child.isDirectory()) {
          for (const nested of collectRelativeFiles(full, rel)) copied.push(`/${nested}`);
        } else if (child.isFile()) {
          copied.push(`/${rel}`);
        }
      }
    } catch (err) {
      if (isFsError(err, "ENOTDIR")) {
        copied.push(`/${entry}`);
      } else {
        throw err;
      }
    }
  }
  copied.sort();
  const sha = meta.sha ?? "dev";
  // scripts/server.mjs historically read buildSha/buildId while the install path
  // (scripts/install/runtime-build.sh) writes only those two keys. Emit the legacy
  // names as well as sha so one build-meta.json serves both readers.
  const buildMeta = {
    sha,
    buildSha: meta.buildSha ?? sha,
    buildId: meta.buildId ?? meta.buildSha ?? sha,
    mode: meta.mode ?? "production",
    builtAt: new Date().toISOString(),
    assets: copied,
  };
  writeFileSync(path.join(buildDir, "build-meta.json"), JSON.stringify(buildMeta, null, 2) + "\n", "utf8");
  return buildMeta;
}

export function trySendFile(filePath, res, method = "GET") {
  if (!filePath) return false;
  let body;
  try {
    body = readFileSync(filePath);
  } catch {
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream");
  res.setHeader("Content-Length", String(body.byteLength));
  res.end(method === "HEAD" ? undefined : body);
  return true;
}

export function msoPublicAssetsPlugin({ publicDir, buildDir }) {
  return {
    name: "mso-public-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const pathname = (req.url ?? "/").split("?")[0] ?? "/";
        if (isReservedPath(pathname)) return next();
        let filePath = null;
        try { filePath = resolveSafeFile(publicDir, pathname); } catch { return next(); }
        if (trySendFile(filePath, res, req.method)) return;
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const pathname = (req.url ?? "/").split("?")[0] ?? "/";
        if (isReservedPath(pathname)) return next();

        let buildFile = null;
        try { buildFile = resolveSafeFile(buildDir, pathname); } catch { return next(); }
        if (trySendFile(buildFile, res, req.method)) return;

        // Missing extensioned assets (e.g. /wallpapers/missing.webp or /_app/immutable/x.js)
        // must fail with 404, except a page load of an app URL that names a file (/editor/a/notes.txt).
        const lastSegment = pathname.split("/").filter(Boolean).pop() ?? "";
        const dest = req.headers?.["sec-fetch-dest"];
        const pageLoad = !pathname.startsWith("/_app/")
          && (dest ? dest === "document" : String(req.headers?.accept ?? "").includes("text/html"));
        if (lastSegment.includes(".") && !pageLoad) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.end(req.method === "HEAD" ? undefined : "Not Found");
          return;
        }

        const indexHtml = path.join(buildDir, "index.html");
        if (trySendFile(indexHtml, res, req.method)) return;
        next();
      });
    },
  };
}
