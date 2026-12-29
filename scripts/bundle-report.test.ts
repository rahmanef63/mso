import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { readBundleReport, bundleViolations } from "./lib/bundle-report.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "mso-bundle-"));
  roots.push(root);
  const build = join(root, "frontend/svelte/build");
  for (const dir of ["entry", "chunks", "assets"]) {
    mkdirSync(join(build, "_app/immutable", dir), { recursive: true });
  }
  writeFileSync(join(root, "frontend/svelte/package.json"), '{"devDependencies":{"svelte":"5"}}');
  return { root, build, index: join(build, "index.html") };
}

describe("fail-closed production bundle budget", () => {
  it("measures the Svelte shell and its static imports once without executing scripts", () => {
    const { root, build, index } = fixture();
    const start = 'throw Error("never execute"); import "../chunks/shared.js"; import "../assets/shell.css";';
    const app = 'import "../chunks/shared.js"; const font = "../assets/text.woff2";';
    const shared = 'const engine = "xterm-screen";';
    writeFileSync(index, `<link rel="modulepreload" href="/_app/immutable/entry/start.js">
      <script src="/_app/immutable/entry/start.js"></script><script>throw Error("unsafe");
      import("/_app/immutable/entry/app.js")</script>`);
    for (const [file, data] of Object.entries({
      "entry/start.js": start, "entry/app.js": app, "chunks/shared.js": shared,
      "assets/shell.css": "body{}", "assets/text.woff2": "font", "chunks/lazy.js": "Konva error",
    })) writeFileSync(join(build, "_app/immutable", file), data);

    const report = readBundleReport(root);
    const entryGzip = gzipSync(start).length + gzipSync(app).length;
    expect(report.runtimeKind).toBe("svelte5");
    expect(report.entry).toMatchObject({ files: 2, gzip: entryGzip });
    expect(report.runtime).toEqual(report.entry);
    expect(report.initial).toMatchObject({ files: 3, gzip: entryGzip + gzipSync(shared).length });
    expect(report.css).toMatchObject({ files: 1, bytes: 6 });
    expect(report.fonts).toMatchObject({ files: 1, bytes: 4 });
    expect(report.initialHeavyModules).toEqual(["Xterm"]);
  });

  it("rejects missing builds, invalid entries and paths outside the static build", () => {
    const { root, index } = fixture();
    expect(() => readBundleReport(root)).toThrow("Missing frontend/svelte/build/index.html");
    for (const html of ['<script>throw Error("never execute")</script>', '<link href="/_app/immutable/a.css">']) {
      writeFileSync(index, html);
      expect(() => readBundleReport(root)).toThrow("Missing Svelte shell entry chunks");
    }
    writeFileSync(index, '<script src="/_app/immutable/../../../outside.js"></script>');
    expect(() => readBundleReport(root)).toThrow("escaped static build root");
  });

  it("rejects missing measurements, over-budget bytes and eager heavy engines", () => {
    const report = { initial: { gzip: 100 }, fonts: { bytes: 10 }, initialHeavyModules: [] };
    const budget = { gzipBytes: { initial: 100 }, preloadedFontBytes: 10 };
    expect(bundleViolations(report, budget)).toEqual([]);
    expect(bundleViolations({ ...report, initial: { gzip: 101 } }, budget)).toHaveLength(1);
    expect(bundleViolations({ ...report, initial: null }, budget)).toHaveLength(1);
    expect(bundleViolations({ ...report, fonts: { bytes: 11 }, initialHeavyModules: ["Konva"] }, budget)).toHaveLength(2);
  });
  it("fails closed on missing fonts, missing engine scan and invalid thresholds", () => {
    const report = { initial: { gzip: 10 }, fonts: { bytes: 1 }, initialHeavyModules: [] };
    const budget = { gzipBytes: { initial: 100 }, preloadedFontBytes: 10 };
    expect(bundleViolations({ ...report, fonts: null }, budget)).toContain("preloaded fonts: missing measurement");
    expect(bundleViolations({ ...report, initialHeavyModules: undefined }, budget)).toContain("Missing eager engine scan");
    expect(bundleViolations(report, { ...budget, gzipBytes: { initial: Number.NaN } })).toContain("initial: invalid budget");
    expect(bundleViolations(report, {})).toContain("Missing gzip bundle budgets");
  });

});
