import assert from "node:assert/strict";
import { test } from "vitest";
import { AcpClient } from "./acp-client";

const fixture = String.raw`
const write = m => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const replies = {};
let second, cancels = 0;
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const { method, id, params, result } = JSON.parse(line);
  if (method === "session/prompt") {
    const turn = params.prompt[0].text;
    if (params.sessionId !== "shared") process.exit(2);
    write({ id: turn, method: "session/request_permission", params: {
      sessionId: params.sessionId, toolCall: { toolCallId: turn },
      options: [{ optionId: "yes", kind: "allow_once" }, { optionId: "no", kind: "reject_once" }]
    } });
    if (turn === "first") write({ id, result: { stopReason: "end_turn" } });
    else second = id;
    return;
  }
  if (method === "session/cancel") { cancels++; return; }
  if (method === "test/results") return write({ id, result: { replies, cancels } });
  if (!second || (id !== "first" && id !== "second") || replies[id]) process.exit(3);
  replies[id] = result.outcome;
  if (replies.first && replies.second) write({ id: second, result: { stopReason: "end_turn" } });
});
`;

test("late ACP approval is cancelled when the same session has started another turn", async t => {
  const asked: unknown[] = [];
  let approve!: (answer: boolean) => void;
  const pending = new Promise<boolean>(resolve => { approve = resolve; });
  const client = new AcpClient({
    command: process.execPath, args: ["-e", fixture], env: {},
    controlTimeoutMs: 3000, promptTimeoutMs: 3000,
    permissionPolicy: request => {
      asked.push(request.toolCall.toolCallId);
      if (request.toolCall.toolCallId === "first") return pending;
      // The peer has requested permission inside the second turn. Release the old decision now.
      approve(true);
      return false;
    },
  });
  t.onTestFinished(() => client.dispose());
  assert.equal(await client.prompt("shared", "first"), "end_turn");
  assert.deepEqual(asked, ["first"]);
  assert.equal(await client.prompt("shared", "second"), "end_turn");
  assert.deepEqual(asked, ["first", "second"]);
  assert.deepEqual(await client.request("test/results", {}), {
    replies: { first: { outcome: "cancelled" }, second: { outcome: "selected", optionId: "no" } },
    cancels: 0,
  });
});
