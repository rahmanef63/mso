import { NextResponse } from "next/server";
import { Readable } from "stream";
import { verifyAuth } from "@/lib/agent/server";
import { apiError } from "@/lib/host/request-api";
import { fileStream, statReadable } from "@/lib/host/fs-api";
import { getSessionActor } from "@/lib/auth/require-session";
import { readAdmission, ReadBusyError } from "@/lib/read-admission";

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_THUMB_INPUT_BYTES = 16 * 1024 * 1024;
const MAX_THUMB_PIXELS = 40_000_000;
const THUMB_MIN_WIDTH = 32;
const THUMB_MAX_WIDTH = 512;
const THUMB_DEFAULT_WIDTH = 256;
const THUMB_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/tiff",
  "image/heic",
  "image/heif",
]);
const THUMB_SHARP_FORMATS = new Set([
  "jpeg",
  "png",
  "webp",
  "gif",
  "avif",
  "tiff",
  "heif",
]);
const admitStream = readAdmission(4, 16);

function parseThumbWidth(raw: string | null): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return THUMB_DEFAULT_WIDTH;
  return Math.max(THUMB_MIN_WIDTH, Math.min(THUMB_MAX_WIDTH, parsed));
}

async function readHandleBounded(handle: Awaited<ReturnType<typeof statReadable>>["handle"], size: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(buf, offset, size - offset, offset);
    if (bytesRead <= 0) break;
    offset += bytesRead;
  }
  return offset === size ? buf : buf.subarray(0, offset);
}

export async function handleGetFsRaw(req: Request): Promise<Response> {
  if (!(await verifyAuth(req)))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const searchParams = new URL(req.url).searchParams;
  const path = searchParams.get("path") ?? "";
  const wantThumb = searchParams.get("thumb") === "1";
  const thumbWidth = wantThumb ? parseThumbWidth(searchParams.get("w")) : 0;
  if (!path) return NextResponse.json({ error: "path required" }, { status: 400 });
  const actor = await getSessionActor();
  if (!actor) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let release: () => void;
  try { release = admitStream(actor); }
  catch (error) {
    if (error instanceof ReadBusyError) return NextResponse.json({ error: "file_streams_busy" }, { status: 429 });
    throw error;
  }

  let info: Awaited<ReturnType<typeof statReadable>>;
  try {
    info = await statReadable(path);
  } catch (e) {
    release();
    return apiError("fs/raw", e, { status: 404, error: "Not found" });
  }

  const base: Record<string, string> = {
    "content-type": info.mime,
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=60",
  };
  if (info.mime === "image/svg+xml") base["content-security-policy"] = "sandbox";
  const toWeb = (s: ReturnType<typeof fileStream>) => {
    let idle: ReturnType<typeof setTimeout>;
    const expire = () => s.destroy(new Error("raw file stream deadline exceeded"));
    const resetIdle = () => { clearTimeout(idle); idle = setTimeout(expire, 10_000); idle.unref?.(); };
    const total = setTimeout(expire, 60_000); total.unref?.();
    const abort = () => s.destroy(new Error("raw file request aborted"));
    s.once("close", () => { clearTimeout(idle); clearTimeout(total); req.signal.removeEventListener("abort", abort); release(); });
    s.on("data", resetIdle);
    req.signal.addEventListener("abort", abort, { once: true });
    resetIdle();
    const web = Readable.toWeb(s, { strategy: { highWaterMark: 64 * 1024, size: chunk => chunk.byteLength } }) as ReadableStream;
    if (req.signal.aborted) abort();
    return web;
  };
  const refuse = async (status: number, error: string) => {
    try { await info.handle.close(); } finally { release(); }
    return NextResponse.json({ error }, { status, headers: { "content-range": `bytes */${info.size}`, "accept-ranges": "bytes" } });
  };

  const range = req.headers.get("range");
  if (wantThumb && !range && THUMB_MIME_TYPES.has(info.mime)) {
    if (info.size === 0) {
      try { await info.handle.close(); } finally { release(); }
      return NextResponse.json({ error: "invalid_image" }, { status: 422 });
    }
    if (info.size > MAX_THUMB_INPUT_BYTES) {
      try { await info.handle.close(); } finally { release(); }
      return NextResponse.json({ error: "image_too_large_for_thumbnail" }, { status: 413 });
    }
    try {
      if (req.signal.aborted) {
        return NextResponse.json({ error: "request_aborted" }, { status: 499 });
      }
      const source = await readHandleBounded(info.handle, info.size);
      const { default: sharp } = await import("sharp");
      const sharpOpts = {
        limitInputPixels: MAX_THUMB_PIXELS,
        animated: false,
        failOn: "error" as const,
      };
      const meta = await sharp(source, sharpOpts).metadata();
      if (
        !meta.format ||
        !THUMB_SHARP_FORMATS.has(meta.format) ||
        !meta.width ||
        !meta.height ||
        meta.width * meta.height > MAX_THUMB_PIXELS
      ) {
        return NextResponse.json({ error: "invalid_image" }, { status: 422 });
      }
      const thumb = await sharp(source, sharpOpts)
        .rotate()
        .resize(thumbWidth, thumbWidth, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 75, effort: 3 })
        .toBuffer();
      return new Response(new Uint8Array(thumb), {
        status: 200,
        headers: {
          "content-type": "image/webp",
          "content-length": String(thumb.length),
          "cache-control": "private, max-age=300",
          "x-content-type-options": "nosniff",
        },
      });
    } catch {
      return NextResponse.json({ error: "invalid_image" }, { status: 422 });
    } finally {
      try { await info.handle.close(); } finally { release(); }
    }
  }

  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (range && (!m || (!m[1] && !m[2]))) return refuse(416, "invalid range");
  if (m) {
    let start = m[1] ? parseInt(m[1], 10) : Math.max(0, info.size - Number(m[2]));
    let end = m[1] && m[2] ? parseInt(m[2], 10) : info.size - 1;
    if (Number.isNaN(start)) start = 0;
    if (Number.isNaN(end) || end >= info.size) end = info.size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) return refuse(416, "invalid range");
    end = Math.min(end, start + MAX_RESPONSE_BYTES - 1);
    return new Response(toWeb(fileStream(info.handle, start, end)), {
      status: 206,
      headers: {
        ...base,
        "content-range": `bytes ${start}-${end}/${info.size}`,
        "content-length": String(end - start + 1),
      },
    });
  }
  if (info.size > MAX_RESPONSE_BYTES) return refuse(413, "large files require a bounded byte range");
  if (info.size === 0) {
    try { await info.handle.close(); } finally { release(); }
    return new Response(null, { headers: { ...base, "content-length": "0" } });
  }

  return new Response(toWeb(fileStream(info.handle, 0, Math.max(0, info.size - 1))), {
    status: 200,
    headers: { ...base, "content-length": String(info.size) },
  });
}
