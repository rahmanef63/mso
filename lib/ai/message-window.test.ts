import { describe, expect, it } from "vitest";
import { boundedMessageWindow, pairToolResults } from "./message-window";
import type { OaMsg } from "./openai-stream";

const round = (id: string): OaMsg[] => [
  { role: "assistant", toolUses: [{ id, name: "fs_list", input: {} }] },
  { role: "tool", results: [{ id, content: id }] },
];

describe("boundedMessageWindow", () => {
  it("keeps the user's request when a long tool loop exceeds the window", () => {
    const messages: OaMsg[] = [{ role: "user", text: "never touch prod" }, ...Array.from({ length: 30 }, (_, i) => round(`c${i}`)).flat()];
    const window = boundedMessageWindow(messages, 40);
    expect(window[0]).toEqual({ role: "user", text: "never touch prod" });
    expect(window[1]?.role).toBe("assistant");
    expect(window.at(-1)).toEqual(messages.at(-1));
  });
  it("does not start on a tool result whose call was cut off", () => {
    const messages: OaMsg[] = [...round("a"), ...round("b"), { role: "user", text: "next" }];
    expect(boundedMessageWindow(messages, 4).map((row) => row.role)).toEqual(["assistant", "tool", "user"]);
  });
  it("drops malformed rows instead of failing on them", () => {
    expect(boundedMessageWindow([null, { role: "tool" }, { role: "system" }, { role: "user", text: "hi" }])).toEqual([{ role: "user", text: "hi" }]);
  });
});

describe("pairToolResults", () => {
  it("leaves complete rounds unchanged", () => {
    const messages: OaMsg[] = [{ role: "user", text: "x" }, ...round("a"), { role: "assistant", text: "done" }];
    expect(pairToolResults(messages)).toEqual(messages);
  });
  it("drops orphan results and closes interrupted calls", () => {
    const paired = pairToolResults([
      { role: "tool", results: [{ id: "gone", content: "x" }] },
      { role: "assistant", toolUses: [{ id: "a", name: "t", input: {} }, { id: "b", name: "t", input: {} }] },
      { role: "tool", results: [{ id: "a", content: "ok" }, { id: "stray", content: "x" }] },
      { role: "user", text: "continue" },
    ]);
    expect(paired.map((row) => row.role)).toEqual(["assistant", "tool", "user"]);
    expect(paired[1]).toMatchObject({ results: [{ id: "a", content: "ok" }, { id: "b", isError: true }] });
  });
});
