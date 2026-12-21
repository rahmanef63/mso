import { json } from "@/lib/api/route";
import { verifyAuth } from "@/lib/agent/server";
import { getSessionContext } from "@/lib/auth/require-session";
import { liveSessionAuthorized } from "@/lib/auth/live-authorization";
import { attachPty, closePty, hasPty } from "@/lib/host/terminal-api";

const HEARTBEAT_MS = 15_000;
const AUTHORITY_CHECK_MS = 1_000;
// A full 256K-char replay is ~342 KiB of base64 plus framing. With a smaller queue every
// reconnect to a busy shell was cut mid-replay and waited out another EventSource retry.
const QUEUE_BYTES = 512 * 1024;

export interface TermStreamOptions {
  authorityIntervalMs?: number;
}

export async function handleTermStream(
  req: Request,
  options: TermStreamOptions = {},
): Promise<Response> {
  if (!(await verifyAuth(req)))
    return json({ error: "unauthorized" }, 401);

  const context = await getSessionContext();
  const actor = context?.session.device_id;
  if (!actor) return json({ error: "unauthorized" }, 401);
  if (!(await liveSessionAuthorized(context.session, "owner").catch(() => false)))
    return json({ error: "forbidden" }, 403);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!id || !hasPty(id, actor))
    return json({ error: "Unknown terminal session" }, 400);
  const last = req.headers.get("last-event-id");
  const from = last ? parseInt(last, 10) || 0 : 0;
  const authorityIntervalMs =
    typeof options.authorityIntervalMs === "number" && options.authorityIntervalMs > 0
      ? options.authorityIntervalMs
      : AUTHORITY_CHECK_MS;

  const enc = new TextEncoder();
  let detach: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let authorityTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let authorized = true;
  let checkingAuthority = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const cleanup = () => {
        closed = true;
        authorized = false;
        if (heartbeat) clearInterval(heartbeat);
        if (authorityTimer) clearInterval(authorityTimer);
        detach?.();
      };
      const send = (s: string) => {
        if (closed) return;
        if (controller.desiredSize !== null && controller.desiredSize <= 0) {
          end();
          return;
        }
        try {
          controller.enqueue(enc.encode(s));
        } catch {
          cleanup();
        }
      };
      const end = () => {
        if (closed) return;
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      const recheckAuthority = async () => {
        if (checkingAuthority || closed) return;
        checkingAuthority = true;
        try {
          const valid = await liveSessionAuthorized(context.session, "owner").catch(() => false);
          if (!valid && !closed) {
            authorized = false;
            end();
            try { closePty(id, actor); } catch { /* Already reaped. */ }
          }
        } finally {
          checkingAuthority = false;
        }
      };
      const deliver = (frame: string, finish = false) => {
        if (!authorized || closed) return;
        send(frame);
        if (finish) end();
      };
      try {
        send(`: open\n\n`);
        detach = attachPty(id, actor, from, {
          onData: (chunk, off) =>
            deliver(`id: ${off}\nevent: data\ndata: ${Buffer.from(chunk, "utf8").toString("base64")}\n\n`),
          onExit: (code) => {
            deliver(`event: exit\ndata: ${code}\n\n`, true);
          },
        });
      } catch {
        send(`event: exit\ndata: -1\n\n`);
        end();
        return;
      }
      // The replay ran before `detach` existed, so a stream that ended during it is still
      // registered. A leaked listener pins the shell: never idle-reaped, never reclaimed.
      if (req.signal.aborted) cleanup();
      if (closed) detach();
      if (!closed) {
        heartbeat = setInterval(() => send(`: ping\n\n`), HEARTBEAT_MS);
        heartbeat.unref?.();
      }
      if (!closed) {
        authorityTimer = setInterval(() => { void recheckAuthority(); }, authorityIntervalMs);
        authorityTimer.unref?.();
      }
      req.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      closed = true;
      authorized = false;
      if (heartbeat) clearInterval(heartbeat);
      if (authorityTimer) clearInterval(authorityTimer);
      detach?.();
    },
  }, new ByteLengthQueuingStrategy({ highWaterMark: QUEUE_BYTES }));

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
      connection: "keep-alive",
    },
  });
}
