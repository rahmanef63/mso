import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AFFORDANCES, evaluate, globToRegExp } from "./ux-parity.mjs";

// The gate exists because four v1 shell/Settings affordances disappeared during the
// Svelte rewrite and nothing failed. These tests pin both directions: a synthetic v2
// tree that lost an affordance FAILS (the regression the gate was built for), and one
// that still owns every affordance PASSES. They run against fixtures, so the suite does
// not need a checked-out v1 tree.

const ROOT = path.resolve(__dirname, "..");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const ROWS = [
  { id: "shell.command-palette", summary: "Command palette", v1: { globs: ["frontend/slices/shell/command-palette.tsx"], marker: "command palette" }, v2: { globs: ["frontend/svelte/src/lib/shell/CommandPalette.svelte"], marker: "command palette" } },
  { id: "shell.lock-screen", summary: "Lock screen", v1: { globs: ["frontend/slices/shell/lock-screen.tsx"], marker: "lock" }, v2: { globs: ["frontend/svelte/src/lib/shell/LockScreen.svelte"], marker: "lock" } },
  { id: "shell.widget-picker", summary: "Widget picker", expect: "v1-only", reason: "no v2 widget picker", v1: { globs: ["frontend/slices/shell/widget-picker.tsx"], marker: "widget" }, v2: { globs: ["frontend/svelte/src/lib/shell/WidgetPicker.svelte"], marker: "widget" } },
];

const V1_FILES = {
  "app/os-root.tsx": "export const root = 1;\n",
  "frontend/slices/shell/command-palette.tsx": "// command palette\n",
  "frontend/slices/shell/lock-screen.tsx": "// lock screen\n",
  "frontend/slices/shell/widget-picker.tsx": "// widget picker\n",
};

/** v2 files that keep every fixture affordance v2 is supposed to own. */
const V2_FILES = {
  "frontend/svelte/src/lib/shell/CommandPalette.svelte": "<script>// command palette</script>\n",
  "frontend/svelte/src/lib/shell/LockScreen.svelte": "<script>// lock screen</script>\n",
};

function tree(files: Record<string, string>, label: string): string {
  const root = mkdtempSync(path.join(os.tmpdir(), `mso-ux-parity-${label}-`));
  roots.push(root);
  for (const [relative, contents] of Object.entries(files)) {
    const full = path.join(root, relative);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  return root;
}

function run(args: string[]) {
  return spawnSync(process.execPath, [path.join(ROOT, "scripts/ux-parity.mjs"), ...args], { encoding: "utf8", timeout: 30_000 });
}

describe("ux parity gate", () => {
  it("keeps the shipped table honest about its shape", () => {
    // A row without a v2 owner glob can never fail, so it would be decoration.
    for (const row of AFFORDANCES) {
      expect(row.id, "every row needs an id").toBeTruthy();
      expect(row.v1.globs.length, `${row.id} needs v1 globs`).toBeGreaterThan(0);
      expect(row.v2.globs.length, `${row.id} needs v2 globs`).toBeGreaterThan(0);
      if (row.expect === "v1-only") expect(row.reason, `${row.id} must say why it is a gap`).toBeTruthy();
      else expect(row.expect ?? "both").toBe("both");
    }
    // Duplicate ids would make the report lie about how much it covered.
    expect(new Set(AFFORDANCES.map((row) => row.id)).size).toBe(AFFORDANCES.length);
  });

  it("passes on a synthetic match", () => {
    const result = evaluate({ v1Root: tree(V1_FILES, "v1-match"), v2Root: tree(V2_FILES, "v2-match"), rows: ROWS.slice(0, 2) });
    expect(result.failures).toEqual([]);
    expect(result.passing).toEqual(["shell.command-palette", "shell.lock-screen"]);
  });

  it("fails when a v1 affordance has no v2 owner", () => {
    // The lock screen was dropped: nothing under its v2 path exists any more.
    const v2Root = tree({ "frontend/svelte/src/lib/shell/CommandPalette.svelte": "// command palette\n" }, "v2-regress");
    const result = evaluate({ v1Root: tree(V1_FILES, "v1-regress"), v2Root, rows: ROWS.slice(0, 2) });
    expect(result.failures.map((f) => [f.id, f.kind])).toEqual([["shell.lock-screen", "missing"]]);
    expect(result.passing).toEqual(["shell.command-palette"]);
  });

  it("fails when the file survives but the affordance was gutted", () => {
    // A leftover empty component is the shape the real regressions had: the path
    // still exists, the control does not.
    const v2Root = tree(
      { "frontend/svelte/src/lib/shell/CommandPalette.svelte": "// command palette\n", "frontend/svelte/src/lib/shell/LockScreen.svelte": "<!-- TODO -->\n" },
      "v2-gutted",
    );
    expect(evaluate({ v1Root: tree(V1_FILES, "v1-gutted"), v2Root, rows: ROWS.slice(0, 2) }).failures.map((f) => f.id)).toEqual(["shell.lock-screen"]);
  });

  it("fails on an open gap and on a stale row", () => {
    const v2Root = tree(V2_FILES, "v2-gap");
    expect(evaluate({ v1Root: tree(V1_FILES, "v1-gap"), v2Root, rows: [ROWS[2]] }).failures.map((f) => f.kind)).toEqual(["open-gap"]);
    // Marker drift: the row still points at a file that no longer contains the control.
    const staleV1 = tree({ "frontend/slices/shell/command-palette.tsx": "// nothing here\n" }, "v1-stale");
    expect(evaluate({ v1Root: staleV1, v2Root, rows: [ROWS[0]] }).failures.map((f) => f.kind)).toEqual(["stale-row"]);
  });

  it("stops treating a closed gap as still open", () => {
    const v2Root = tree({ ...V2_FILES, "frontend/svelte/src/lib/shell/WidgetPicker.svelte": "// widget\n" }, "v2-closed");
    expect(evaluate({ v1Root: tree(V1_FILES, "v1-closed"), v2Root, rows: [ROWS[2]] }).failures.map((f) => f.kind)).toEqual(["closed-gap"]);
  });

  it("ignores test files and nested build output", () => {
    const v2Root = tree(
      {
        "frontend/svelte/src/lib/shell/CommandPalette.svelte.test.ts": "// command palette\n",
        "frontend/svelte/src/lib/shell/LockScreen.svelte": "// lock\n",
        "frontend/svelte/src/lib/build/CommandPalette.svelte": "// command palette\n",
        "frontend/svelte/src/lib/node_modules/x/CommandPalette.svelte": "// command palette\n",
      },
      "v2-noise",
    );
    const result = evaluate({ v1Root: tree(V1_FILES, "v1-noise"), v2Root, rows: ROWS.slice(0, 2) });
    expect(result.failures.map((f) => f.id)).toEqual(["shell.command-palette"]);
  });

  it("exits non-zero from the CLI on a regression and zero on a match", () => {
    const v1Root = tree(V1_FILES, "v1-cli");
    const v2Match = tree(V2_FILES, "v2-cli-match");
    const v2Regress = tree({ "frontend/svelte/src/lib/shell/LockScreen.svelte": "// lock\n" }, "v2-cli-regress");
    const table = path.join(tree({}, "table"), "rows.mjs");
    writeFileSync(table, `export const AFFORDANCES = ${JSON.stringify(ROWS.slice(0, 2))};\n`);

    const regress = run(["--v1", v1Root, "--v2", v2Regress, "--table", table]);
    expect(regress.status, regress.stderr).toBe(1);
    expect(`${regress.stdout}${regress.stderr}`).toContain("missing");

    const match = run(["--v1", v1Root, "--v2", v2Match, "--table", table]);
    expect(match.status, match.stderr).toBe(0);
    expect(match.stdout).toContain("2/2 matched");

    // Report-only never reddens a pipeline, even with a regression present.
    expect(run(["--v1", v1Root, "--v2", v2Regress, "--table", table, "--report-only"]).status).toBe(0);
  });

  it("refuses to call a non-v1 or missing tree parity", () => {
    const bogus = run(["--v1", tree({ "README.md": "hello\n" }, "not-v1"), "--v2", tree(V2_FILES, "v2-invalid")]);
    expect(bogus.status).toBe(2);
    expect(bogus.stderr).toContain("does not look like an MSO v1 tree");
    expect(run(["--v1", path.join(os.tmpdir(), "mso-ux-parity-does-not-exist")]).status).toBe(2);
    expect(run([]).status).toBe(2);
  });

  it("globs stay inside one path segment unless doubled", () => {
    expect(globToRegExp("a/*.ts").test("a/b.ts")).toBe(true);
    expect(globToRegExp("a/*.ts").test("a/b/c.ts")).toBe(false);
    expect(globToRegExp("a/**/*.ts").test("a/b/c.ts")).toBe(true);
    expect(globToRegExp("a/**/*.ts").test("a/x.ts")).toBe(true);
  });

  it("is opt-in: not part of the CI gate script", () => {
    const scripts = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts;
    expect(scripts.check ?? "").not.toContain("ux-parity");
    expect(scripts["pr:local"] ?? "").not.toContain("ux-parity");
    expect(scripts["parity:ux"], "the gate needs a documented entry point").toContain("ux-parity.mjs");  });
});
