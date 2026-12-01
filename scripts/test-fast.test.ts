import { describe, expect, it } from "vitest";

import { classify, partition } from "./test-fast.mjs";

describe("test:fast purity classifier", () => {
  it("classifies a mocked file as impure", () => {
    expect(classify("lib/http/router.test.ts").length).toBeGreaterThan(0);
  });

  it("flags the module-level mutable state behind the shared-worker flake", () => {
    // mso-agent-keybinds.mjs caches bindings in a module-level `let`, so it leaks
    // across files when a worker is reused. The classifier must resolve that
    // through the test file's import graph, not just the test file itself.
    expect(classify("scripts/mso-agent-help.test.ts")).toContain(
      "module-mutable-let",
    );
  });

  it("flags process.env writes performed by an imported bench module", () => {
    expect(classify("scripts/bench-memory-calibration.test.ts")).toContain(
      "process.env-write",
    );
  });

  it("flags a spawned CLI, which owns ports, locks and state directories", () => {
    expect(classify("scripts/mso-gateway-state.test.ts")).toContain(
      "subprocess",
    );
  });

  it("partitions without dropping or duplicating files", () => {
    const files = [
      "lib/http/router.test.ts",
      "scripts/mso-agent-help.test.ts",
      "lib/contracts/app-catalog.test.ts",
    ];
    const { pure, impure } = partition(files);
    expect(pure).toContain("lib/contracts/app-catalog.test.ts");
    expect(impure.map((row) => row.file)).toContain("lib/http/router.test.ts");
    expect(pure.length + impure.length).toBe(files.length);
  });
});
