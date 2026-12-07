import { ApiError, resolveRawMediaUrl } from "./media-api.ts";

/**
 * Bounded preview transport, mirroring v1's text view: ask for one Range window,
 * then cap the stream at 512 KiB even when the server ignores the range or sends
 * no Content-Length. The reader is owned here, so it is cancelled as soon as the
 * cap is hit instead of pulling a 2 GB log into the tab.
 */
export const MAX_PREVIEW_BYTES = 512 * 1024;

export type PreviewText = { text: string; truncated: boolean };

function declaredSize(response: Response): number | null {
  const length = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(length) && length > 0) return length;
  const range = /bytes\s+\d+-\d+\/(\d+)/i.exec(response.headers.get("content-range") ?? "");
  if (range) {
    const total = Number(range[1]);
    if (Number.isFinite(total) && total > 0) return total;
  }
  return null;
}

export async function readPreviewText(
  path: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  limit = MAX_PREVIEW_BYTES,
): Promise<PreviewText> {
  const response = await fetcher(resolveRawMediaUrl(path), {
    method: "GET",
    headers: { Range: `bytes=0-${limit - 1}`, Accept: "text/plain, */*" },
    signal,
    cache: "no-store",
  });
  if (!response.ok && response.status !== 206) {
    throw new ApiError(`Could not read this file (${response.status}).`, response.status);
  }

  // A declared size beyond the cap is truncation even if the body ends early.
  let truncated = (declaredSize(response) ?? 0) > limit;
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;

  if (response.body) {
    const reader = response.body.getReader();
    let cancelled = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const remaining = limit - bytes;
        if (value.byteLength >= remaining) {
          text += decoder.decode(value.subarray(0, remaining), { stream: true });
          bytes += remaining;
          truncated = true;
          await reader.cancel();
          cancelled = true;
          break;
        }
        text += decoder.decode(value, { stream: true });
        bytes += value.byteLength;
      }
    } finally {
      if (!cancelled) await reader.cancel().catch(() => {});
    }
  } else {
    const buffer = new Uint8Array(await response.arrayBuffer());
    const slice = buffer.byteLength > limit ? buffer.subarray(0, limit) : buffer;
    truncated ||= buffer.byteLength > limit;
    text = decoder.decode(slice);
  }

  text += decoder.decode();
  return { text, truncated };
}
