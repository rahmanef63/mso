import { describe, expect, it } from "vitest";
import { redactText } from "./redact-text";

describe("redactText cost", () => {
  it.each([
    ["one unbroken token", "a".repeat(400_000)],
    ["dotted names", "a.".repeat(200_000)],
    ["dashed names", "a-".repeat(200_000)],
  ])("stays linear on %s", (_name, text) => {
    const started = performance.now();
    expect(redactText(text)).toBe(text);
    // The quadratic patterns needed minutes for this input.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it("still redacts at the end of a long run and after punctuation", () => {
    expect(redactText(`${"x-".repeat(2_000)}api_key=hunter2`)).toMatch(/api_key=\[redacted\]$/);
    expect(redactText("my.service-token: abc123")).toBe("my.service-token: [redacted]");
    expect(redactText("--url=https://ann:pw@h/x -postgres://ann:pw@db")).toBe("--url=https://ann:[redacted]@h/x -postgres://ann:[redacted]@db");
  });
});
