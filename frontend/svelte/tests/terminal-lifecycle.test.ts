import { test } from "node:test";
import assert from "node:assert/strict";
import { createTerminalController, type TerminalState } from "../src/lib/terminal/term-controller.ts";
import { FakeEventSource } from "./terminal-refactor-fixtures.ts";
import { addTab, closeTab, createTab } from "../src/lib/terminal/term-tabs.ts";

const bridge = { surface: "web" as const, apiBaseOrigin: null };

test("a closed tab id is not reused while a late update can still refer to it", () => {
  const { tabs } = closeTab([createTab(1), createTab(2)], 2);
  const next = addTab(tabs, "/project", 3);
  assert.equal(next.activeId, 3);
  assert.equal(next.tabs.at(-1)?.cwd, "/project");
});

test("reconnecting detaches the old input queue, including a failed request that completes late", async () => {
  const sources: FakeEventSource[] = [];
  const request = Promise.withResolvers<Response>();
  const received: string[] = [];
  const states: TerminalState[] = [];
  const ctrl = createTerminalController(s => states.push(s), {
    bridge,
    createEventSource() {
      const source = new FakeEventSource();
      sources.push(source);
      return source;
    },
    async fetcher(input, init) {
      const url = String(input);
      if (url.endsWith("/open")) return Response.json({ id: "pty-" + (sources.length + 1) });
      if (url.endsWith("/input")) {
        const { id, data } = JSON.parse(String(init?.body));
        received.push([id, data].join("/"));
        if (id === "pty-1") return request.promise;
      }
      return Response.json({ ok: true });
    },
  });
  await ctrl.connect();
  sources[0].emitOpen();
  const first = ctrl.sendRaw("old");
  await ctrl.connect();
  sources[1].emitOpen();
  const second = ctrl.sendRaw("new");
  request.resolve(Response.json({ error: "old session" }, { status: 500 }));
  await Promise.all([first, second]);
  assert.deepEqual(received, ["pty-1/old", "pty-2/new"]);
  assert.equal(states.at(-1)?.status, "connected");
  assert.equal(states.at(-1)?.error, null);
  ctrl.dispose();
});

test("failed stream initialization releases the remote session once", async () => {
  const closed: string[] = [];
  const ctrl = createTerminalController(() => {}, {
    bridge, createEventSource() { throw new Error("unavailable"); },
    async fetcher(input, init) {
      if (String(input).endsWith("/open")) return Response.json({ id: "pty-orphan" });
      if (String(input).endsWith("/close")) closed.push(JSON.parse(String(init?.body)).id);
      return Response.json({ ok: true });
    },
  });
  await ctrl.connect();
  ctrl.dispose();
  assert.deepEqual(closed, ["pty-orphan"]);
});
