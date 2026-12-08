import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, open, rm, writeFile, type FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
let actor = "viewer", authOk = true;
const handles: FileHandle[] = [], responses: Response[] = [];
vi.mock("@/lib/agent/server", () => ({ verifyAuth: async () => authOk }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionActor: async () => actor }));
vi.mock("@/lib/host/fs-api", async importOriginal => {
  const original = await importOriginal() as typeof import("@/lib/host/fs-api");
  return { ...original, statReadable: async (name: string) => {
    const info = await original.statReadable(name); handles.push(info.handle); return info;
  } };
});
import { GET } from "./route";
let root: string, small: string, large: string;
beforeEach(async () => {
  actor = "viewer"; authOk = true; handles.length = 0; responses.length = 0;
  root = await mkdtemp(path.join(os.tmpdir(), "mso-raw-bounds-"));
  vi.stubEnv("OS_FS_READ_ROOTS", root);
  small = path.join(root, "small.txt"); large = path.join(root, "large.mp4");
  await writeFile(small, "abcdef");
  const handle = await open(large, "w"); await handle.truncate(40 * 1024 * 1024); await handle.close();
});
afterEach(async () => {
  for (const response of responses) await response.body?.cancel().catch(() => undefined);
  vi.useRealTimers();
  await vi.waitFor(async () => { for (const handle of handles) await expect(handle.stat()).rejects.toThrow(); });
  vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true });
});
async function get(name = small, range?: string, signal?: AbortSignal) {
  const response = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(name)}`, { headers: range ? { range } : {}, signal }));
  responses.push(response); return response;
}
describe("bounded Viewer raw file responses", () => {
  it("returns 401 when unauthenticated and does not open descriptors", async () => {
    authOk = false;
    const response = await get();
    expect(response.status).toBe(401);
    expect(handles).toHaveLength(0);
  });
  it("refuses missing path parameter with 400", async () => {
    const response = await GET(new Request("http://localhost/api/v1/fs/raw"));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "path required" });
    expect(handles).toHaveLength(0);
  });
  it("refuses paths escaping the allowed roots", async () => {
    const response = await get("/etc/passwd");
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Path outside readable roots" });
    expect(handles).toHaveLength(0);
  });
  it("closes empty-file descriptors before returning an empty body", async () => {
    await writeFile(small, "");
    const response = await get();
    expect(response.status).toBe(200); expect(response.headers.get("content-length")).toBe("0");
    await expect(handles[0].stat()).rejects.toThrow();
    await writeFile(small, "later");
    expect(await response.text()).toBe("");
  });
  it("preserves exact small-file bytes and suffix seeking", async () => {
    expect(await (await get()).text()).toBe("abcdef");
    const suffix = await get(small, "bytes=-2");
    expect(suffix.status).toBe(206); expect(suffix.headers.get("content-range")).toBe("bytes 4-5/6");
    expect(await suffix.text()).toBe("ef");
  });
  it("refuses large full responses and clips large ranges without buffering the file", async () => {
    expect((await get(large)).status).toBe(413);
    const response = await get(large, "bytes=0-");
    expect(response.status).toBe(206);
    expect(response.headers.get("content-length")).toBe(String(32 * 1024 * 1024));
    expect(response.headers.get("content-range")).toBe(`bytes 0-${32 * 1024 * 1024 - 1}/${40 * 1024 * 1024}`);
  });
  it.each(["bytes=-0", "bytes=9-10", "bytes=2-1", "bytes=0-1,2-3", "garbage"])("closes invalid ranges: %s", async range => {
    expect((await get(small, range)).status).toBe(416);
    await expect(handles[0].stat()).rejects.toThrow();
  });
  it("rejects excess per-device streams before opening a descriptor and releases cancelled slots", async () => {
    for (let i = 0; i < 4; i++) expect((await get(large, "bytes=0-")).status).toBe(206);
    expect((await get(large, "bytes=0-")).status).toBe(429); expect(handles).toHaveLength(4);
    await responses[0].body!.cancel();
    await vi.waitFor(async () => { await expect(handles[0].stat()).rejects.toThrow(); });
    await vi.waitFor(async () => expect((await get(large, "bytes=0-")).status).toBe(206));
  });
  it("rejects process-wide saturation across devices before opening a descriptor", async () => {
    for (let i = 0; i < 16; i++) { actor = `viewer-${i}`; expect((await get(large, "bytes=0-")).status).toBe(206); }
    actor = "another"; expect((await get(large, "bytes=0-")).status).toBe(429); expect(handles).toHaveLength(16);
  });
  it("closes the descriptor on client abort", async () => {
    const controller = new AbortController(), response = await get(large, "bytes=0-", controller.signal);
    const reader = response.body!.getReader();
    controller.abort(); await expect(reader.read()).rejects.toThrow(/aborted/); reader.releaseLock();
  });
  it("closes idle streams and releases their descriptors", async () => {
    vi.useFakeTimers();
    const response = await get(large, "bytes=0-"), reader = response.body!.getReader();
    await reader.read();
    await vi.advanceTimersByTimeAsync(10_001);
    await expect(reader.read()).rejects.toThrow(/deadline/); reader.releaseLock();
  });
  it("closes a continuously read stream at the total lifetime", async () => {
    vi.useFakeTimers();
    const response = await get(large, "bytes=0-"), reader = response.body!.getReader();
    for (let i = 0; i < 6; i++) { await reader.read(); await vi.advanceTimersByTimeAsync(9_000); }
    await reader.read(); await vi.advanceTimersByTimeAsync(6_001);
    await expect(reader.read()).rejects.toThrow(/deadline/); reader.releaseLock();
  });
  it("renders bounded WebP thumbnails when thumb=1 is requested and closes descriptors", async () => {
    const { default: sharp } = await import("sharp");
    const imgPath = path.join(root, "photo.png");
    const rawPng = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 30, g: 120, b: 220 } },
    }).png().toBuffer();
    await writeFile(imgPath, rawPng);

    const response = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(imgPath)}&thumb=1&w=160`));
    responses.push(response);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const out = Buffer.from(await response.arrayBuffer());
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBeLessThanOrEqual(160);
    expect(meta.height).toBeLessThanOrEqual(160);
    await expect(handles[0].stat()).rejects.toThrow();

    // Corrupt image fails cleanly with 422 and still closes its descriptor.
    const badImg = path.join(root, "broken.png");
    await writeFile(badImg, "not a png");
    const badRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(badImg)}&thumb=1&w=160`));
    responses.push(badRes);
    expect(badRes.status).toBe(422);
    expect(await badRes.json()).toEqual({ error: "invalid_image" });
  });

  it("enforces thumbnail width clamps, byte limits, pixel limits, and SVG sandboxing", async () => {
    const { default: sharp } = await import("sharp");
    const big = await sharp({
      create: { width: 900, height: 900, channels: 3, background: { r: 10, g: 20, b: 30 } },
    }).png().toBuffer();
    const imgPath = path.join(root, "clamp.png");
    await writeFile(imgPath, big);

    // Clamps below min (32) and above max (512), defaults on non-numeric.
    const minRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(imgPath)}&thumb=1&w=4`));
    responses.push(minRes);
    expect(minRes.status).toBe(200);
    expect((await sharp(Buffer.from(await minRes.arrayBuffer())).metadata()).width).toBe(32);

    const maxRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(imgPath)}&thumb=1&w=9999`));
    responses.push(maxRes);
    expect(maxRes.status).toBe(200);
    expect((await sharp(Buffer.from(await maxRes.arrayBuffer())).metadata()).width).toBe(512);

    const defRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(imgPath)}&thumb=1&w=invalid`));
    responses.push(defRes);
    expect(defRes.status).toBe(200);
    expect((await sharp(Buffer.from(await defRes.arrayBuffer())).metadata()).width).toBe(256);

    // Empty image fails with 422.
    const emptyImg = path.join(root, "empty.png");
    await writeFile(emptyImg, "");
    const emptyRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(emptyImg)}&thumb=1`));
    responses.push(emptyRes);
    expect(emptyRes.status).toBe(422);
    expect(await emptyRes.json()).toEqual({ error: "invalid_image" });

    // Oversized image (>16 MiB) fails with 413 without reading into sharp.
    const hugeImg = path.join(root, "huge.png");
    const h = await open(hugeImg, "w");
    await h.truncate(17 * 1024 * 1024);
    await h.close();
    const hugeRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(hugeImg)}&thumb=1`));
    responses.push(hugeRes);
    expect(hugeRes.status).toBe(413);
    expect(await hugeRes.json()).toEqual({ error: "image_too_large_for_thumbnail" });

    // Real SVG bypasses sharp and keeps sandbox CSP.
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>';
    const svgPath = path.join(root, "vector.svg");
    await writeFile(svgPath, svgText);
    const svgRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(svgPath)}&thumb=1`));
    responses.push(svgRes);
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");
    expect(svgRes.headers.get("content-security-policy")).toBe("sandbox");
    expect(await svgRes.text()).toBe(svgText);

    // SVG disguised with a .png extension must be rejected instead of rasterized.
    const polyglotPath = path.join(root, "disguised.png");
    await writeFile(polyglotPath, svgText);
    const polyRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(polyglotPath)}&thumb=1`));
    responses.push(polyRes);
    expect(polyRes.status).toBe(422);
    expect(await polyRes.json()).toEqual({ error: "invalid_image" });

    // Pixel-bomb header (>40M pixels) fails with 422.
    const bomb = Buffer.from(big);
    // Patch PNG IHDR width/height (bytes 16..24) to 10000x10000 = 100M pixels.
    bomb.writeUInt32BE(10_000, 16);
    bomb.writeUInt32BE(10_000, 20);
    const bombPath = path.join(root, "bomb.png");
    await writeFile(bombPath, bomb);
    const bombRes = await GET(new Request(`http://localhost/api/v1/fs/raw?path=${encodeURIComponent(bombPath)}&thumb=1`));
    responses.push(bombRes);
    expect(bombRes.status).toBe(422);
    expect(await bombRes.json()).toEqual({ error: "invalid_image" });
  });
});
