import { describe, expect, it } from "vitest";
import { auditFeatures, isFixedRadius, isPixelFontSize, parseContractTable } from "./check-features.mjs";

describe("feature contract governance checker", () => {
  it("maps every Svelte feature module on disk to a declarative contract entry", () => {
    const { metrics, details } = auditFeatures();
    expect(details.missingContract).toEqual([]);
    expect(details.orphanContracts).toEqual([]);
    expect(metrics.slicesMissingContract).toBe(0);
    expect(metrics.orphanContractEntries).toBe(0);
  });

  it("parses surfaceKind classifications cleanly from feature-contracts.ts", () => {
    const table = parseContractTable();
    expect(table.get("shell")?.surfaceKind).toBe("shell");
    expect(table.get("integrations")?.surfaceKind).toBe("iframe");
    expect(table.get("workflows")?.surfaceKind).toBe("frame");
  });

  it("counts fixed radii but not tokens, pills, circles or resets", () => {
    expect(isFixedRadius("0.5rem")).toBe(true);
    expect(isFixedRadius("8px 8px 0 0")).toBe(true);
    expect(isFixedRadius("var(--ui-control-radius)")).toBe(false);
    expect(isFixedRadius("var(--feature-panel-radius, 0.5rem)")).toBe(false);
    expect(isFixedRadius("999px")).toBe(false);
    expect(isFixedRadius("50%")).toBe(false);
    expect(isFixedRadius("0")).toBe(false);
    expect(isFixedRadius("inherit !important")).toBe(false);
  });

  it("counts pixel font sizes but not relative or token sizes", () => {
    expect(isPixelFontSize("13px")).toBe(true);
    expect(isPixelFontSize("12.5px")).toBe(true);
    expect(isPixelFontSize("0.8125rem")).toBe(false);
    expect(isPixelFontSize("0.9em")).toBe(false);
    expect(isPixelFontSize("var(--feature-type)")).toBe(false);
    expect(isPixelFontSize("calc(var(--feature-type) * 0.9)")).toBe(false);
  });

  it("reports fixed style counts per feature module and leaves the shell out", () => {
    const { metrics, details } = auditFeatures();
    expect(details.fixedStyleBySlice.shell).toBeUndefined();
    const sum = Object.values(details.fixedStyleBySlice).reduce((acc, row) => acc + row.radius, 0);
    expect(sum).toBe(metrics.fixedRadiusDeclarations);
  });
});
