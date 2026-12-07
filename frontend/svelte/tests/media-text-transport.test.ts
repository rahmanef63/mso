import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PREVIEW_BYTES, readPreviewText } from "../src/lib/media/media-text-transport.ts";

const signal = new AbortController().signal;
const encoder = new TextEncoder();

function streamOf(chunks: Uint8Array[], onCancel?: () => void): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= chunks.length) { controller.close(); return; }
      controller.enqueue(chunks[index++]!);
    },
    cancel() { onCancel?.(); },
  });
}

const url = (input: RequestInfo | URL) => String(input);

test("asks for one Range window and caps a chunked body without Content-Length", async () => {
  let cancelled = false;
  const chunk = new Uint8Array(64 * 1024).fill(120);
  const chunks = Array.from({ length: 10 }, () => chunk); // 640 KiB, no header
  const fetcher: typeof fetch = async (input, init) => {
    assert.match(url(input), /\/api\/v1\/fs\/raw\?path=/);
    assert.equal((init?.headers as Record<string, string>).Range, `bytes=0-${MAX_PREVIEW_BYTES - 1}`);
    return new Response(streamOf(chunks, () => { cancelled = true; }), { status: 200 });
  };
  const { text, truncated } = await readPreviewText("/media/big.txt", signal, fetcher);
  assert.equal(Buffer.byteLength(text, "utf8"), MAX_PREVIEW_BYTES);
  assert.equal(truncated, true);
  assert.equal(cancelled, true, "the owned reader must be cancelled at the cap");
});

test("a declared size beyond the cap marks truncation even when the body ends early", async () => {
  const fetcher: typeof fetch = async () =>
    new Response(streamOf([encoder.encode("short")]), {
      status: 206,
      headers: { "content-range": `bytes 0-4/${MAX_PREVIEW_BYTES * 4}` },
    });
  const { text, truncated } = await readPreviewText("/media/small.txt", signal, fetcher);
  assert.equal(text, "short");
  assert.equal(truncated, true);
});

test("a partial response that fits stays untruncated", async () => {
  const fetcher: typeof fetch = async () =>
    new Response(streamOf([encoder.encode("hello "), encoder.encode("world")]), {
      status: 206,
      headers: { "content-length": "11", "content-range": "bytes 0-10/11" },
    });
  const { text, truncated } = await readPreviewText("/media/notes.txt", signal, fetcher);
  assert.equal(text, "hello world");
  assert.equal(truncated, false);
});

test("a failed read is an error, not an empty preview", async () => {
  const fetcher: typeof fetch = async () => new Response("nope", { status: 404 });
  await assert.rejects(readPreviewText("/media/missing.txt", signal, fetcher), /Could not read this file \(404\)/);
});
