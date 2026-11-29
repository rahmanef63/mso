#!/usr/bin/env node
// Apple review acceptance harness (workstream D, read-only on product source).
//
// Independent, machine-checkable acceptance suite for the MSO Apple OS shell.
// Runs against a production `vite build` served by vite preview and (optionally)
// the real Rust shell host, using synthetic fixtures only.
//
// Usage:
//   cd frontend/svelte && bun run build
//   node tests/apple-review-acceptance.mjs                          # fresh temp dir, printed
//   node tests/apple-review-acceptance.mjs --label=after            # same, tagged
//   node tests/apple-review-acceptance.mjs --out-dir=$HOME/qa-run  # explicit directory
//   node tests/apple-review-acceptance.mjs --origin=self-test   # verify the probes themselves
//   node tests/apple-review-acceptance.mjs --origin=rust --viewport=390,1440
//
// Exit code: 0 = all checks passed, 1 = at least one check failed, 2 = harness error.
//
// The per-check inventory, thresholds and the desktop/iPad-only cases are documented in the
// suite modules that implement them (apple-review-suite-*.mjs), one surface per file.
//
// Every screenshot is rejected unless its pixel variance proves real content and its
// dimensions match the viewport, so a blank or cropped capture fails the run.
// --origin=self-test runs each probe against a synthetic DOM and asserts it both
// bites on the bad case and clears on the good case.
//
// Module layout, split so no file grows past the architecture ratchet:
//   apple-review-config.mjs             viewports, themes, bar selectors, hit targets
//   apple-review-probes-*.mjs           in-page probes (chrome, panes, phone, ipad, utils)
//   apple-review-suite-*.mjs            one surface or one device per module
//   apple-review-selftest*.mjs          probe verification against synthetic DOM
//   apple-review-fixtures.mjs           Files 40-entry fixture, malformed prefs, SW stub
//   apple-review-screenshots.mjs        screenshot capture and validation
//
// This file is the driver only: argument parsing, report shape, run order and teardown.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchChromium } from "./_browser-launch.mjs";
import {
  RUST_BIN, startRustHost, startVitePreview,
} from "./_os-matrix-servers.mjs";
import { createFilesFixture, stubServiceWorker } from "./apple-review-fixtures.mjs";
import { VIEWPORTS, THEMES } from "./apple-review-config.mjs";
import { selfTest } from "./apple-review-selftest.mjs";
import { runViewportSuite } from "./apple-review-suite-viewport.mjs";
import { runIpadSuite } from "./apple-review-suite-ipad.mjs";
import { runPrefsErrorCase } from "./apple-review-suite-prefs.mjs";
import { validateScreenshots } from "./apple-review-suite-screenshots.mjs";
import { analysePng } from "./apple-review-screenshots.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SVELTE_DIR = path.resolve(HERE, "..");

function parseArgs(argv) {
  const out = {
    // Never a fixed path under the shared temp dir: a pre-created symlink there would
    // redirect our screenshots and report. mkdtempSync creates a fresh 0700 directory,
    // so the default is safe by construction.
    outDir: mkdtempSync(path.join(os.tmpdir(), "mso-apple-qa-")),
    label: "before",
    origin: "vite",
    viewportsOnly: null,
  };
  for (const arg of argv.slice(2)) {
    const [key, value] = arg.replace(/^--/, "").split("=");
    if (key === "out-dir" && value) out.outDir = value;
    else if (key === "label" && value) out.label = value;
    else if (key === "origin" && value) out.origin = value;
    else if (key === "viewport" && value) out.viewportsOnly = value.split(",").map(Number);
  }
  return out;
}

// SIGTERM, then SIGKILL if the child does not leave within 5s. A preview server that
// ignores SIGTERM otherwise hangs the whole run after its report is complete.
async function stopProcess(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = once(proc, "exit").then(() => true).catch(() => true);
  proc.kill("SIGTERM");
  const timer = new Promise((resolve) => setTimeout(() => resolve(false), 5000));
  if (await Promise.race([exited, timer])) return;
  proc.kill("SIGKILL");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
}

async function main() {
  const args = parseArgs(process.argv);
  const outDir = path.resolve(args.outDir);
  // The default is already a fresh 0700 mkdtemp directory; an explicit --out-dir is the
  // caller's choice, so create it rather than silently relocating it.
  mkdirSync(outDir, { recursive: true });
  console.log(`[apple-review-acceptance] writing screenshots and report to ${outDir}`);

  const report = {
    harness: "apple-review-acceptance",
    label: args.label,
    origin: args.origin,
    outDir,
    startedAt: new Date().toISOString(),
    buildPresent: existsSync(path.join(SVELTE_DIR, "build/index.html")),
    rustBinaryAvailable: existsSync(RUST_BIN),
    checks: [],
    defects: [],
    screenshots: [],
    pageErrors: [],
    pass: false,
  };

  const record = (check, status, details, defect = null) => {
    report.checks.push({ check, status, ...details });
    if (status === "fail") {
      report.defects.push({ check, ...(defect ?? details) });
    }
  };

  // 40 entries, so the Files body is guaranteed to overflow. With the shared 2-entry
  // fixture the body fits by accident and the unbounded-body defect is invisible.
  const { server: backendServer, state: fixtureState } = createFilesFixture(40);
  let vite = null;
  let rust = null;
  let browser = null;

  try {
    backendServer.listen(0, "127.0.0.1");
    await once(backendServer, "listening");
    const apiOrigin = `http://127.0.0.1:${backendServer.address().port}`;

    vite = await startVitePreview(apiOrigin);
    rust = await startRustHost(apiOrigin);
    const origin = args.origin === "rust" ? rust?.origin ?? vite.origin : vite.origin;
    report.originResolved = origin;
    browser = await launchChromium();

    if (args.origin === "self-test") {
      const results = await selfTest(browser);
      const failed = results.filter((r) => !r.ok);
      report.checks = results.map((r) => ({ check: `self-test:${r.name}`, status: r.ok ? "pass" : "fail", ...r }));
      for (const r of failed) report.defects.push({ check: `self-test:${r.name}`, expected: r.expected, actual: r.actual });
      report.pass = failed.length === 0;
      console.log(JSON.stringify({ pass: report.pass, results }, null, 2));
      if (!report.pass) process.exitCode = 1;
      return;
    }

    const viewports = args.viewportsOnly
      ? VIEWPORTS.filter((v) => args.viewportsOnly.includes(v.width))
      : VIEWPORTS;

    for (const viewport of viewports) {
      for (const theme of THEMES) {
        await runViewportSuite({
          browser, record, report, outDir, origin, fixtureState, viewport, theme, stubServiceWorker,
        });
      }
    }

    await runIpadSuite({ browser, record, report, outDir, origin, fixtureState });
    await runPrefsErrorCase({ browser, record, report, outDir, origin, backendServer });

    const shotsOk = await validateScreenshots({ report, outDir, analysePng, path });
    record("screenshots", shotsOk ? "pass" : "fail", {
      count: report.screenshots.length,
      flat: report.screenshots.filter((s) => s.status === "fail").map((s) => s.file),
    });

    report.pass = report.defects.length === 0;
  } finally {
    report.finishedAt = new Date().toISOString();
    writeFileSync(path.join(outDir, `acceptance-${args.label}.json`), `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify(report, null, 2));
    await browser?.close().catch(() => {});
    await stopProcess(rust?.proc);
    await stopProcess(vite?.proc);
    backendServer.closeAllConnections();
    await new Promise((resolve) => backendServer.close(resolve));
  }

  process.exitCode = report.pass ? 0 : 1;
  // Lingering preview/host children can hold the event loop open after the report is
  // written; every result is already on disk, so exit deterministically.
  process.exit(process.exitCode);
}

await main().catch((err) => {
  console.error(`[apple-review-acceptance] harness error: ${err instanceof Error ? err.stack : String(err)}`);
  process.exitCode = 2;
});
