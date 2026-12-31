import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importsFromSource, scriptBlocks } from "./lib/import-graph.mjs";
import { fixedStyleDeclarations } from "./feature-style-ratchet.mjs";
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

  it.each([
    ["nested alias", '<script>import { read } from "$lib/b/internal/read";</script>'],
    ["nested relative", '<script>import { read } from "../../b/internal/read";</script>'],
    ["lazy Svelte markup", '{#await import("$lib/b/internal/read")}loading{/await}'],
    ["quoted markers", '<script>const a = "<!--";\nimport "$lib/b/internal/read";\nconst b = "-->";</script>'],
    ["unpaired marker", '<script>const a = "<!--";\nimport "$lib/b/internal/read";</script><!-- note -->'],
    ["lazy import with a comment", '<script>import(/* lazy */ "$lib/b/internal/read");</script>'],
    ["static template", '<script>import(`$lib/b/internal/read`);</script>'],
    ["type import", '<script lang="ts">import type { Row } from "$lib/b/internal/read";</script>'],
  ])("finds a private sibling import via %s without treating shell composition as a leak", (_, source) => {
    const root = mkdtempSync(join(tmpdir(), "mso-feature-import-"));
    try {
      const lib = join(root, "frontend/svelte/src/lib");
      for (const dir of ["a/ui", "b/internal", "shell/root", "support/private"]) {
        mkdirSync(join(lib, dir), { recursive: true });
      }
      writeFileSync(join(lib, "feature-contracts.ts"), [
        'a: { surfaceKind: "frame" },',
        'b: { surfaceKind: "frame" },',
        'shell: { surfaceKind: "shell" },',
        'support: { surfaceKind: "support" },',
      ].join("\n"));
      writeFileSync(join(lib, "b/internal/read.ts"), "export const read = 1;");
      writeFileSync(join(lib, "support/private/state.ts"), "export const state = 1;");
      writeFileSync(join(lib, "shell/root/Body.svelte"), '{#await import("$lib/b/internal/read")}loading{/await}');
      const file = join(lib, "a/ui/Card.svelte");
      writeFileSync(file, '<script>import "$lib/support/private/state";</script>');
      const control = auditFeatures(root).details;
      expect(control.withoutBarrel).toEqual([]);
      expect(control.privateImports).toEqual([]);
      expect(control.frameWithoutAppFrame).not.toContain("b");
      writeFileSync(file, source);
      expect(auditFeatures(root).details.withoutBarrel).toEqual(["b"]);
      writeFileSync(join(lib, "b/index.ts"), 'export { read } from "./internal/read";');
      writeFileSync(join(lib, "a/Other.ts"), 'import { read } from "$lib/b";');
      const mixed = auditFeatures(root).details;
      expect(mixed.withoutBarrel).toEqual([]);
      expect(mixed.privateImports.map(({ file }) => file)).toEqual(["frontend/svelte/src/lib/a/ui/Card.svelte"]);
      writeFileSync(file, '<script>import { read } from "$lib/b";</script>');
      expect(auditFeatures(root).details.privateImports).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("shares script and markup boundaries across the import graph and migration checks", () => {
    const source = [
      '<!-- <script>import "$lib/ignored";</script> -->',
      '<script module>import "$lib/one";</script>',
      '<script>const label = "<!--";\nimport "$lib/two";</script>',
      '<style>/* import("$lib/ignored") */</style>',
      '{#await import("$lib/three")}loading{/await}',
    ].join("\n");
    expect(scriptBlocks(source)).toBe('import "$lib/one";\nconst label = "<!--";\nimport "$lib/two";');
    expect(importsFromSource(source, "List.svelte").map(({ spec }) => spec))
      .toEqual(["$lib/one", "$lib/two", "$lib/three"]);
  });

  it("ignores examples in comments and strings but checks real TypeScript imports", () => {
    const root = mkdtempSync(join(tmpdir(), "mso-feature-boundary-"));
    try {
      const lib = join(root, "frontend/svelte/src/lib");
      mkdirSync(join(lib, "a"), { recursive: true });
      mkdirSync(join(lib, "b/internal"), { recursive: true });
      writeFileSync(join(lib, "feature-contracts.ts"), 'a: { surfaceKind: "frame" },\nb: { surfaceKind: "frame" },');
      writeFileSync(join(lib, "b/internal/row.ts"), "export const row = 1;");
      const importer = join(lib, "a/load.ts");
      writeFileSync(importer, [
        '// import "$lib/b/internal/row";',
        '/* export { row } from "$lib/b/internal/row" */',
        'const example = \'import("$lib/b/internal/row")\';',
      ].join("\n"));
      writeFileSync(join(lib, "a/Card.svelte"), '<!--\n{#await import("$lib/b/internal/row")}\n-->');
      expect(auditFeatures(root).details.privateImports).toEqual([]);
      writeFileSync(importer, 'export const load = () => import(/* split */ `$lib/b/internal/row`);');
      expect(auditFeatures(root).details.privateImports).toEqual([
        { file: "frontend/svelte/src/lib/a/load.ts", spec: "$lib/b/internal/row" },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("counts fixed radii but not tokens, pills, circles or resets", () => {
    expect(isFixedRadius("0.5rem")).toBe(true);
    expect(isFixedRadius("8px 8px 0 0")).toBe(true);
    expect(isFixedRadius("var(--ui-control-radius)")).toBe(false);
    expect(isFixedRadius("var(--feature-panel-radius, 0.5rem)")).toBe(false);
    expect(isFixedRadius("var(--ui-control-radius) 8px")).toBe(true);
    expect(isFixedRadius("var(--ui-control-radius, calc(1rem + 2px)) 0 0 var(--other)")).toBe(false);
    expect(isFixedRadius("var(--radius-2) / 0.5rem")).toBe(true);
    expect(isFixedRadius("999px")).toBe(false);
    expect(isFixedRadius("50%")).toBe(false);
    expect(isFixedRadius("0")).toBe(false);
    expect(isFixedRadius("inherit !important")).toBe(false);
  });

  it("excludes comments but keeps adjacent declarations and mixed corner radii", () => {
    const root = mkdtempSync(join(tmpdir(), "mso-style-counter-"));
    try {
      mkdirSync(join(root, "demo"));
      writeFileSync(join(root, "demo", "Card.svelte"), [
        "<!" + "-- border-radius: 1px; -->",
        "<style>/* font-size: 12px; */",
        ".card { border-radius: var(--round) 6px; font-size: /* label */ 14px; }",
        "</style>",
      ].join("\n"));
      const { radius, pixelFont } = fixedStyleDeclarations(root, ["demo"]);
      expect({ radius, pixelFont }).toEqual({ radius: 1, pixelFont: 1 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
