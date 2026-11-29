import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, closeTerminal, openTerminal, resizeTerminal, sendTerminalInput, terminalStreamUrl } from "../src/lib/terminal/term-api.ts";

// The terminal API is the only place that talks to /api/v1/term/*. Every failure
// path must fail closed with a curated message: PTY errors carry host detail.
const signal = new AbortController().signal;

test("term-api matches real MSO PTY endpoints, validates JSON fail-closed, and supports desktop bridge", async () => {
  const calls: Array<{ url: string; body: unknown; creds: unknown; keepalive?: boolean }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, creds: init?.credentials, keepalive: init?.keepalive });
    assert.equal(init?.method, "POST");
    assert.equal(init?.cache, "no-store");
    return url.endsWith("/open") ? Response.json({ id: "pty-abc" }) : Response.json({ ok: true });
  };
  assert.equal((await openTerminal({ cols: 100, rows: 30, cwd: "/srv" }, signal, fetcher)).id, "pty-abc");
  await sendTerminalInput("pty-abc", "ls -la\r", signal, fetcher);
  await resizeTerminal("pty-abc", 120, 40, signal, fetcher);
  await closeTerminal("pty-abc", signal, fetcher, undefined, true);
  assert.deepEqual(calls.map((c) => c.url), ["/api/v1/term/open", "/api/v1/term/input", "/api/v1/term/resize", "/api/v1/term/close"]);
  assert.deepEqual(calls[0].body, { cols: 100, rows: 30, cwd: "/srv" });
  assert.deepEqual(calls[1].body, { id: "pty-abc", data: "ls -la\r" });
  assert.deepEqual(calls[2].body, { id: "pty-abc", cols: 120, rows: 40 });
  assert.deepEqual(calls[3].body, { id: "pty-abc" });
  assert.equal(calls[3].keepalive, true);
  assert.equal(calls[0].creds, "same-origin");

  const bridge = { surface: "tauri-desktop" as const, apiBaseOrigin: "http://127.0.0.1:3000" };
  assert.equal(terminalStreamUrl("pty/1", bridge), "http://127.0.0.1:3000/api/v1/term/stream?id=pty%2F1");
  await assert.rejects(openTerminal({}, signal, async () => Response.json({ id: "" })), /open response is invalid/);
  await assert.rejects(sendTerminalInput("pty-1", "x", signal, async () => Response.json({ ok: false })), /response is invalid/);
  await assert.rejects(
    openTerminal({}, signal, async () => new Response("<html>err</html>", { headers: { "Content-Type": "text/html" } })),
    /API is unavailable/,
  );
});

test("term-api maps 401, 403, 429, and 5xx safely without leaking raw upstream errors", async () => {
  for (const status of [401, 403, 429, 500, 503]) {
    await assert.rejects(
      openTerminal({}, signal, async () => Response.json({ error: "secret internal stack trace" }, { status })),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, status);
        assert.ok(!err.message.includes("secret internal"));
        if (status === 403) assert.match(err.message, /Owner role/i);
        if (status === 401) assert.match(err.message, /session/i);
        return true;
      },
    );
  }
});

test("term-api rejects out-of-range grid sizes and blank session ids before any request", async () => {
  let posted = 0;
  const fetcher: typeof fetch = async () => { posted += 1; return Response.json({ ok: true }); };
  for (const [cols, rows] of [[1, 24], [80, 1], [501, 24], [80, 501], [80.5, 24]]) {
    await assert.rejects(openTerminal({ cols, rows }, signal, fetcher), /dimensions must be integers/);
    await assert.rejects(resizeTerminal("pty-1", cols, rows, signal, fetcher), /dimensions must be integers/);
  }
  await assert.rejects(resizeTerminal("", 80, 24, signal, fetcher), /session ID is required/);
  await assert.rejects(closeTerminal("   ", signal, fetcher), /session ID is required/);
  assert.equal(posted, 0);
});
