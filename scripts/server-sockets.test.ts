import { afterEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect, type Socket } from "node:net";
import { attachSocketProxy } from "./server-sockets.mjs";

const servers: Server[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(
    servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function listen(server: Server): Promise<number> {
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as { port: number }).port;
}

describe("attachSocketProxy interval authorization", () => {
  it("uses cached authorization for chunks instead of calling authorize per chunk, and tears down when interval auth revokes", async () => {
    const upstream = createServer();
    upstream.on("upgrade", (_req, socket) => {
      sockets.push(socket as Socket);
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      socket.on("data", (chunk) => socket.write(chunk));
    });
    const upstreamPort = await listen(upstream);

    let allowed = true;
    let authCalls = 0;
    const proxy = createServer();
    attachSocketProxy(
      proxy,
      async () => {
        authCalls += 1;
        return allowed
          ? {
              identity: "dev-1",
              target: `http://127.0.0.1:${upstreamPort}/ws`,
              headers: { upgrade: "websocket", connection: "Upgrade" },
            }
          : null;
      },
      { intervalMs: 60 },
    );
    const proxyPort = await listen(proxy);

    const client = connect(proxyPort, "127.0.0.1");
    sockets.push(client);
    const handshake = once(client, "data");
    client.write("GET /ws HTTP/1.1\r\nHost: app.test\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    expect((await handshake)[0].toString()).toContain("101 Switching Protocols");

    // Initial connect + handshake verification = 2 calls.
    const callsAfterHandshake = authCalls;
    expect(callsAfterHandshake).toBe(2);

    // Send 30 separate chunks rapidly; authorize must NOT be invoked per chunk.
    let received = "";
    const allEchoed = new Promise<void>((resolve) => {
      client.on("data", (chunk) => {
        received += chunk.toString();
        if (received.length >= 30 * 4) resolve();
      });
    });
    for (let i = 0; i < 30; i += 1) {
      client.write(`m${String(i).padStart(3, "0")}`);
    }
    await allEchoed;
    expect(authCalls).toBeLessThan(10);

    // Revoking authorization must close the live socket on the next interval tick.
    const closed = once(client, "close");
    allowed = false;
    await closed;
  }, 5000);
});
