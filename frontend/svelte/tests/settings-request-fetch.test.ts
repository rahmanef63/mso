import { test } from "node:test";
import assert from "node:assert/strict";
import { detectShellBridge } from "../src/lib/shell-bridge.ts";
import { requestJson } from "../src/lib/settings/settings-request.ts";

test("requestJson invokes fetcher detached from options so Window.fetch never throws Illegal invocation", async () => {
  let seenThis: unknown = Symbol("unset");
  const strictFetcher = function (this: unknown) {
    seenThis = this;
    if (this !== undefined && this !== globalThis) {
      throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
    }
    return Promise.resolve(Response.json({ ok: true }));
  } as unknown as typeof fetch;

  const data = await requestJson("/api/mcp/tokens", {
    label: "MCP status",
    signal: new AbortController().signal,
    fetcher: strictFetcher,
    bridge: detectShellBridge(),
  });
  assert.deepEqual(data, { ok: true });
  assert.equal(seenThis, undefined);
});
