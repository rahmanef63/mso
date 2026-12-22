import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseByteRange } from "./byte-range";
import { dispatchMsoRequest } from "./router";
import { upstreamResponseHeaders } from "./upstream-headers";

let root = "";
const get = (url: string, headers: Record<string, string> = {}) =>
  dispatchMsoRequest(new Request(`http://localhost${url}`, { headers }), root);

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "mso-router-responses-"));
  fs.mkdirSync(path.join(root, "app/api/item/[id]"), { recursive: true });
  fs.writeFileSync(path.join(root, "app/api/item/[id]/route.ts"), "export const GET = () => new Response('ok');");
  fs.mkdirSync(path.join(root, "frontend/svelte/build"), { recursive: true });
  fs.writeFileSync(path.join(root, "frontend/svelte/build/clip.webm"), "0123456789");
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("static byte ranges", () => {
  it("answers a media Range request with 206 and only those bytes", async () => {
    const res = await get("/clip.webm", { range: "bytes=2-5" });
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(await res.text()).toBe("2345");
  });

  it("answers 416 past the end, and the whole file without a usable range", async () => {
    const past = await get("/clip.webm", { range: "bytes=10-" });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe("bytes */10");
    const full = await get("/clip.webm");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(await full.text()).toBe("0123456789");
    expect((await get("/clip.webm", { range: "bytes=0-1", "if-range": '"x"' })).status).toBe(200);
  });

  it("parses suffix, open and invalid ranges", () => {
    expect(parseByteRange("bytes=-3", 10)).toEqual({ start: 7, end: 9 });
    expect(parseByteRange("bytes=4-", 10)).toEqual({ start: 4, end: 9 });
    expect(parseByteRange("bytes=4-99", 10)).toEqual({ start: 4, end: 9 });
    expect(parseByteRange("bytes=-0", 10)).toBe("invalid");
    for (const ignored of ["bytes=5-2", "bytes=0-1,3-4", "items=0-1", "bytes=-", null]) {
      expect(parseByteRange(ignored, 10)).toBeNull();
    }
  });
});

describe("router error responses", () => {
  it("answers 400, not 500, for a path parameter that is not valid percent-encoding", async () => {
    expect((await get("/api/item/%zz")).status).toBe(400);
  });

  it("labels a miss as plain text", async () => {
    const res = await get("/missing.js");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  });
});

it("drops the upstream encoding, compressed length and hop-by-hop headers", () => {
  const headers = upstreamResponseHeaders(new Response("plain", {
    headers: { "content-encoding": "gzip", "content-length": "25", connection: "keep-alive, x-hop", "x-hop": "1", "transfer-encoding": "chunked", "x-app": "kept" },
  }));
  expect([...headers.keys()].sort()).toEqual(["content-type", "x-app"]);
});
