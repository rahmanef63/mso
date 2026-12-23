import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultRecipient, draftScope, matchRecipients, mention, messageText, needsReview,
  prepareAttempt, readAttachment, recipientKey, submissionProblem, type ComposerRecipient,
} from "../src/lib/assistant/composer.ts";

const owner: ComposerRecipient = { kind: "owner", id: "owner", label: "Owner" };
const agent: ComposerRecipient = { kind: "agent", id: "review", label: "Verifier", revision: 2 };
const peer: ComposerRecipient = { kind: "peer", id: "review", label: "Design room" };
const offline = { ...peer, id: "unpaired", disabledReason: "Not paired" };
const recipients = [owner, defaultRecipient, agent, peer, offline];

test("only an explicit leading @ command can open recipient selection", () => {
  assert.equal(mention("Reply to name@example.test or @review"), null);
  assert.deepEqual(mention("  @Verify note"), { query: "verify", rest: "note" });
  assert.deepEqual(matchRecipients(recipients, "self"), [owner]);
  assert.deepEqual(matchRecipients(recipients, "alfa"), [defaultRecipient]);
  assert.deepEqual(matchRecipients(recipients, "veri"), [agent]);
  assert.deepEqual(matchRecipients(recipients, "peer"), [peer, offline]);
  assert.deepEqual(matchRecipients(recipients, "missing"), []);
});

test("recipient identity includes kind and session even if ids overlap", () => {
  const scopes = new Set(["chat:one", "chat:two"].flatMap((key) =>
    recipients.map((recipient) => draftScope(key, recipientKey(recipient)))));
  assert.equal(scopes.size, recipients.length * 2);
});

test("unavailable and revoked targets fail closed and all agent or peer requests require review", () => {
  assert.match(submissionProblem(undefined, "test", false), /unavailable/);
  assert.equal(submissionProblem(offline, "test", false), offline.disabledReason);
  for (const recipient of recipients) {
    assert.equal(needsReview(recipient, false), recipient.kind === "agent" || recipient.kind === "peer");
    assert.equal(needsReview(recipient, true), true);
  }
});

test("a peer accepts up to 24 KiB of UTF-8 text and never accepts a file", () => {
  const exact = "文".repeat(8192);
  assert.equal(submissionProblem(peer, exact, false), "");
  assert.match(submissionProblem(peer, exact + "x", false), /24 KiB/);
  assert.match(submissionProblem(peer, "short", true), /text messages only/);
});

test("profile limits apply to the whole request including JSON and attachment bytes", () => {
  assert.equal(submissionProblem(agent, "x".repeat(8000), false), "");
  assert.match(submissionProblem(agent, "x".repeat(8001), false), /8,000/);
  assert.match(submissionProblem(agent, "文".repeat(6000), false), /16 KiB/);
  const text = messageText("x".repeat(7990), { name: "test.txt", content: "sample" });
  assert.match(submissionProblem(agent, text, true), /8,000/);
});

test("an attachment is user-selected UTF-8 text, quoted in the exact message for review", async () => {
  const file = new File(["hello\r\n<example>"], "Report 2.md", { type: "text/markdown" });
  assert.equal(messageText("  summarize  ", await readAttachment(file)),
    "summarize\n\nAttached text from Report 2.md\n> hello\n> <example>");
  assert.equal(messageText("  no file  "), "no file");
  const boundary = new File(["x".repeat(4096)], "limit.txt");
  assert.equal((await readAttachment(boundary)).content.length, 4096);
});

test("wrong type, invalid name, binary, undecodable, oversized and blank attachments are rejected", async () => {
  const invalid = [
    new File(["data"], "unknown.bin"), new File(["data"], "invoice.txt", { type: "application/pdf" }),
    new File(["data"], ".hidden.txt"), new File(["data"], "bad\nname.md"), new File(["\0"], "data.txt"),
    new File([new Uint8Array([0xc3, 0x28])], "invalid.txt"), new File(["x".repeat(4097)], "big.txt"),
    new File(["  \n  "], "empty.txt"), new File(["\u202ehidden"], "preview.md"),
  ];
  for (const file of invalid) await assert.rejects(readAttachment(file));
});

test("retrying the same payload retains the id, changing the target or message starts a distinct request", () => {
  const first = prepareAttempt("chat-one:peer:hello");
  assert.equal(prepareAttempt(first.fingerprint, first).requestId, first.requestId);
  assert.notEqual(prepareAttempt("chat-two:peer:hello", first).requestId, first.requestId);
  assert.notEqual(prepareAttempt("chat-one:agent:hello", first).requestId, first.requestId);
  assert.notEqual(prepareAttempt("chat-one:peer:changed", first).requestId, first.requestId);
  assert.notEqual(prepareAttempt(first.fingerprint).requestId, first.requestId);
});
