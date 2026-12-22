import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { zipStream } from "./fs-zip";

const SIZE = 2 * 1024 * 1024;
let root = "";
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-zip-stream-")));
  vi.stubEnv("OS_FS_READ_ROOTS", root);
  // fs-zip.test.ts watches the shared temp directory for leaks while this file runs.
  vi.stubEnv("TMPDIR", root);
  await fs.writeFile(path.join(root, "blob.bin"), randomBytes(SIZE));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});
afterEach(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

async function closed(stream: Readable): Promise<void> {
  if (!stream.closed) await new Promise((resolve) => stream.once("close", resolve));
}

it("delivers a whole archive to a slow client that keeps reading", async () => {
  const stream = await zipStream(root, ["blob.bin"]);
  let bytes = 0, chunks = 0;
  for await (const chunk of stream) {
    bytes += (chunk as Buffer).length;
    if (++chunks <= 5) await vi.advanceTimersByTimeAsync(40_000);
  }
  expect(bytes).toBeGreaterThan(SIZE);
});
it("reports an error and frees the archive slot when the client stops reading", async () => {
  const stream = await zipStream(root, ["blob.bin"]);
  const failure = new Promise<Error>((resolve) => stream.once("error", resolve));
  await vi.advanceTimersByTimeAsync(130_000);
  expect((await failure).message).toMatch(/stalled/);
  await closed(stream);
  const next = await zipStream(root, ["blob.bin"]);
  next.destroy(); await closed(next);
});
