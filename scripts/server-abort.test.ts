import { once } from "node:events";
import { createConnection } from "node:net";
import { expect, it } from "vitest";
import { createMsoHttpServer } from "./server.mjs";

it("aborts a Web Fetch handler when its client disconnects before headers", async () => {
  let started!: (signal: AbortSignal) => void;
  const entered = new Promise<AbortSignal>(resolve => { started = resolve; });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const server = createMsoHttpServer({
    dispatch: async (req: Request) => {
      started(req.signal);
      await pending;
      return new Response("finished");
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
  const socket = createConnection(address.port, "127.0.0.1");
  try {
    socket.write("GET /api/health HTTP/1.1\r\nHost: localhost\r\n\r\n");
    const signal = await entered;
    expect(signal.aborted).toBe(false);
    socket.destroy();
    await expect.poll(() => signal.aborted).toBe(true);
  } finally {
    release();
    socket.destroy();
    server.closeAllConnections();
    server.close();
  }
});
