import { describe, expect, it } from "vitest";
import { parseMultipart } from "@/lib/host/fs-api";

const encoder = new TextEncoder();
/** Counts how much of an endless body the parser accepted before giving up. */
function endless(prefix: string, filler: string) {
  const state = { bytes: 0 };
  const chunk = encoder.encode(filler.repeat(1024));
  let first = true;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = first ? encoder.encode(prefix) : chunk; first = false;
      state.bytes += next.byteLength; controller.enqueue(next);
    },
  });
  return { stream, state };
}
async function consume(stream: ReadableStream<Uint8Array>) {
  for await (const part of parseMultipart(stream, "b", 200 * 1024 * 1024)) for await (const chunk of part.body) void chunk;
}

describe("multipart framing is bounded apart from the file bytes", () => {
  it.each([
    ["part headers", "--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"", "a"],
    ["preamble", "", "a"],
    ["boundary line", "--b", "a"],
  ])("refuses endless %s early", async (_label, prefix, filler) => {
    const { stream, state } = endless(prefix, filler);
    await expect(consume(stream)).rejects.toThrow(/malformed multipart/);
    expect(state.bytes).toBeLessThan(256 * 1024);
  });
});
