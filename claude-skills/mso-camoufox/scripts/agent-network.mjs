import { LIMIT, safe } from "./agent-policy.mjs";

// The fixture adapter fetches anonymous GET/HEAD only. Manual redirects, a response
// budget and a context-wide byte budget apply before materializing any response body.
export async function configureContext(context, allowed, ownsPage, activeDownload) {
  if (typeof context.routeWebSocket !== "function") throw safe("runtime_unsupported");
  let total = 0, loading = 0;
  const pending = new Set();
  context.once("close", () => { for (const controller of pending) controller.abort(); });
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const controller = new AbortController();
    let reader, timer, admitted = false;
    try {
      const request = route.request(), frame = request.frame(), page = frame.page();
      if (!ownsPage(page) || frame !== page.mainFrame() || !allowed(request.url()) ||
        !["GET", "HEAD"].includes(request.method()) || loading >= 8 || total >= 32 * 1024 * 1024) return await route.abort();
      ++loading; admitted = true; pending.add(controller);
      timer = setTimeout(() => controller.abort(), 8000);
      const response = await fetch(request.url(), {
        method: request.method(), redirect: "manual", credentials: "omit", signal: controller.signal,
      });
      const attachment = /^(?:attachment)(?:;|$)/i.test(response.headers.get("content-disposition") ?? "");
      if ((response.status >= 300 && response.status < 400) || (attachment && !activeDownload(page, request.url())) ||
          Number(response.headers.get("content-length")) > LIMIT.artifact) return await route.abort();
      const chunks = []; let size = 0;
      reader = response.body?.getReader();
      if (reader) for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        size += value.byteLength; total += value.byteLength;
        if (size > LIMIT.artifact || total > 32 * 1024 * 1024) throw safe("network_byte_limit");
        chunks.push(value);
      }
      const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
      for (const name of ["content-type", "content-disposition", "content-security-policy", "permissions-policy",
        "cross-origin-opener-policy", "cross-origin-embedder-policy", "cross-origin-resource-policy"]) {
        const value = response.headers.get(name); if (value) headers[name] = value;
      }
      await route.fulfill({ status: response.status, headers, body: Buffer.concat(chunks, size) });
    } catch { await route.abort().catch(() => {}); }
    finally {
      clearTimeout(timer); controller.abort(); pending.delete(controller); if (admitted) --loading;
      await reader?.cancel().catch(() => {});
    }
  });
}
