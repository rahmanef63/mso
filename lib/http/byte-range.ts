// Single byte ranges for static media. Safari refuses to play a <video> or <audio>
// whose server answers a Range request with the whole file.

import type fs from "node:fs";
import { MsoResponse } from "./mso-fetch";

export type ByteRange = { start: number; end: number };

/** null: ignore the header and send everything. "invalid": answer 416. */
export function parseByteRange(header: string | null, size: number): ByteRange | "invalid" | null {
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(header?.trim() ?? "");
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const length = Number(match[2]);
    if (length === 0 || size === 0) return "invalid";
    return { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (match[2] && Number(match[2]) < start) return null;
  return start >= size ? "invalid" : { start, end };
}

/** 206, 416, or null when the whole file should be sent. Advertises range support. */
export async function rangeResponse(
  handle: fs.promises.FileHandle, size: number, headers: Headers, req: Request,
): Promise<Response | null> {
  headers.set("accept-ranges", "bytes");
  // Static ETags are weak, so an If-Range validator can never match: send it all.
  if (req.method.toUpperCase() !== "GET" || req.headers.has("if-range")) return null;
  const range = parseByteRange(req.headers.get("range"), size);
  if (!range) return null;
  if (range === "invalid") {
    headers.set("content-range", `bytes */${size}`);
    headers.set("cache-control", "no-store");
    return new MsoResponse(null, { status: 416, headers });
  }
  const chunk = new Uint8Array(range.end - range.start + 1);
  const { bytesRead } = await handle.read(chunk, 0, chunk.byteLength, range.start);
  headers.set("content-range", `bytes ${range.start}-${range.start + bytesRead - 1}/${size}`);
  headers.set("content-length", String(bytesRead));
  return new MsoResponse(chunk.subarray(0, bytesRead), { status: 206, headers });
}
