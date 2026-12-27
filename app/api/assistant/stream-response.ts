import { streamPreparedSelectedModel } from "@/lib/ai/selected-model-stream";

type StreamInput = Omit<Parameters<typeof streamPreparedSelectedModel>[0], "signal" | "emit">;

export function demoAssistantResponse(): Response {
  const encoder = new TextEncoder();
  const chunks = [
    "This is a demo response using mock data only. ",
    "The sample warning says the background worker restarted 2 minutes ago. ",
    "Check System Monitor, then inspect `/Projects/example-next-app/logs/worker.log` in Files. ",
    "In a live deployment, use Terminal after signing in behind Tailscale or a protected proxy.",
  ];
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks)
          controller.enqueue(
            encoder.encode(
              `event: delta\ndata: ${JSON.stringify(chunk)}\n\n`,
            ),
          );
        controller.enqueue(
          encoder.encode(`event: done\ndata: {"stopReason":"demo"}\n\n`),
        );
        controller.close();
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
      },
    },
  );
}

/** The owner handler passes a prepared, rechecked selection. Both disconnect paths cancel it. */
export function assistantStreamResponse(requestSignal: AbortSignal, input: StreamInput): Response {
  const encoder = new TextEncoder();
  const sse = (event: string, data: unknown) =>
    encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const localAbort = new AbortController();
  const signal = AbortSignal.any([requestSignal, localAbort.signal]);
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: string, data: unknown) => {
        if (!closed && !signal.aborted) controller.enqueue(sse(event, data));
      };
      try {
        await streamPreparedSelectedModel({ ...input, signal, emit });
      } catch (error) {
        if (!signal.aborted)
          emit(
            "error",
            error instanceof Error ? error.message : "stream_error",
          );
      } finally {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            /* disconnected */
          }
        }
      }
    },
    cancel() {
      closed = true;
      localAbort.abort(new Error("assistant client disconnected"));
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      connection: "keep-alive",
    },
  });
}
