import { describe, expect, it } from "vitest";
import { compactSessionContext } from "./session-policy";
import type { AgentSession } from "./session-types";

const record = (history: unknown[], contextSummary?: string) => ({
  memorySnapshot: {}, history, events: [], contextSummary, compactThresholdTokens: 700_000, compactionCount: 0,
}) as unknown as AgentSession;

describe("compaction summary", () => {
  const filler = Array.from({ length: 80 }, (_, i) => ({ role: i % 2 ? "user" : "assistant", text: `turn ${i} ${"y".repeat(20_000)}` }));

  it("keeps the user's original limits when their turn leaves the history", () => {
    const next = compactSessionContext(record([{ role: "user", text: "Never restart the production database" }, ...filler]), "2026-01-01T00:00:00.000Z");
    expect(JSON.stringify(next.history)).not.toContain("production database");
    expect(next.contextSummary).toContain("Never restart the production database");
  });

  it("still has them after a second compaction", () => {
    const first = compactSessionContext(record([{ role: "user", text: "Never restart the production database" }, ...filler]), "2026-01-01T00:00:00.000Z");
    const second = compactSessionContext(record([...first.history, ...filler], first.contextSummary), "2026-01-02T00:00:00.000Z");
    expect(second.contextSummary).toContain("Never restart the production database");
  });
});
