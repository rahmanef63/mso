import assert from "node:assert/strict";
import { test } from "node:test";
import { chatKey, syncDraft } from "../src/lib/assistant/assistant-drafts.ts";

test("a follow-up typed during generation follows the first persisted turn", () => {
  const first = { activeThreadId: null, messages: [{ id: "1", role: "user" as const, text: "ping" }] };
  const saved = { ...first, activeThreadId: "t1" };
  const drafts = { [chatKey(first.activeThreadId)]: "follow up" };
  syncDraft(drafts, first, saved);
  assert.equal(drafts[chatKey(saved.activeThreadId)], "follow up");
  assert.equal(drafts[chatKey(first.activeThreadId)], "");
});

test("opening a saved conversation leaves the new-chat draft alone and restores the existing draft", () => {
  const fresh = { activeThreadId: null, messages: [] };
  const saved = { activeThreadId: "t1", messages: [] };
  const drafts = { [chatKey(fresh.activeThreadId)]: "new chat", [chatKey(saved.activeThreadId)]: "resume" };
  syncDraft(drafts, fresh, saved);
  assert.equal(drafts[chatKey(saved.activeThreadId)], "resume");
  syncDraft(drafts, saved, fresh);
  assert.equal(drafts[chatKey(fresh.activeThreadId)], "new chat");
});
