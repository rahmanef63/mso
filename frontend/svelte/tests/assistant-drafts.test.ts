import assert from "node:assert/strict";
import { test } from "node:test";
import { chatKey, recoverRejectedDraft, rejectedKey, restoreRejectedDraft, syncDraft } from "../src/lib/assistant/assistant-drafts.ts";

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

test("rejection returns an untouched prompt to the exact thread", () => {
  const key = chatKey("first");
  const drafts = { [key]: "", [chatKey("other")]: "other draft" };
  recoverRejectedDraft(drafts, key, "first draft", true);
  assert.deepEqual(drafts, { [key]: "first draft", [chatKey("other")]: "other draft" });
});

for (const next of ["second draft", ""]) {
  test("late rejection preserves " + (next ? "new text" : "edit then clear") + " until explicit restoration", () => {
    const key = chatKey("first"), other = chatKey("other");
    const drafts: Record<string, string> = { [key]: next, [other]: "separate" };
    recoverRejectedDraft(drafts, key, "original", false);
    assert.equal(drafts[key], next);
    assert.equal(drafts[rejectedKey(key)], "original");
    restoreRejectedDraft(drafts, other);
    assert.equal(drafts[other], "separate");
    restoreRejectedDraft(drafts, key);
    restoreRejectedDraft(drafts, key);
    assert.equal(drafts[key], next ? "second draft\n\noriginal" : "original");
    assert.equal(drafts[rejectedKey(key)], undefined);
  });
}
