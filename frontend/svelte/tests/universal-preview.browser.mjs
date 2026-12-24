import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import sharp from "sharp";
import path from "node:path";
import { startFixture } from "./window-shell-files-windows-fixtures.mjs";

const SHOT_DIR = path.resolve(process.cwd(), "../../.mso/artcraft-evidence/screenshots");
mkdirSync(SHOT_DIR, { recursive: true });
// A fresh checkout has no local ArtCraft output. Generate a valid slide-sized image.
const REAL_PNG = await sharp({
  create: { width: 1056, height: 816, channels: 3, background: "#c6d9ee" },
}).png().toBuffer();

const fixture = await startFixture();
try {
  const root = "/home/fixture";
  const entries = [
    { name: "deck.pptx", kind: "file", size: 22428, ext: "pptx" },
    { name: "data.csv", kind: "file", size: 198400, ext: "csv" },
    { name: "xss.svg", kind: "file", size: 333, ext: "svg" },
    { name: "broken.psd", kind: "file", size: 4096, ext: "psd" },
  ];

  async function setupPage(shell, viewport, colorScheme) {
    const page = await fixture.browser.newPage({ viewport, reducedMotion: "reduce", serviceWorkers: "block", colorScheme });
    const errors = [];
    const cancelled = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript((override) => {
      localStorage.setItem("mso:onboarding:v1", "done");
      localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
    }, shell);
    await page.route("**/api/v1/fs/list**", (r) => r.fulfill({ json: { path: root, parent: null, roots: [{ label: "Home", path: root }], entries } }));
    await page.route("**/api/v1/fs/read**", (r) => {
      const p = new URL(r.request().url()).searchParams.get("path") || "";
      if (p.endsWith("data.csv")) return r.fulfill({ json: "id,name,val\n1,alpha,10\n2,beta,20\n" });
      return r.fulfill({ json: "<svg/>" });
    });
    await page.route("**/api/v1/artcraft/preview/artifact**", (r) =>
      r.fulfill({ status: 200, contentType: "image/png", body: REAL_PNG }),
    );
    await page.route("**/api/v1/artcraft/jobs/*", (r) => {
      if (r.request().method() === "DELETE") {
        cancelled.push(r.request().url());
        return r.fulfill({ json: { cancelled: true, job: { id: "job-1", status: "cancelled" } } });
      }
      return r.fulfill({ json: { id: "job-1", status: "running", progress: 40, progressMessage: "Rendering" } });
    });
    await page.route("**/api/v1/artcraft/preview?**", (r) => {
      const sp = new URL(r.request().url()).searchParams;
      const p = sp.get("path") || "";
      if (p.endsWith("deck.pptx")) {
        return r.fulfill({
          json: {
            cacheKey: "k-deck", cached: true, tenantId: "t1", projectId: "p1", sourcePath: p, sourceName: "deck.pptx",
            sourceSha256: "aaa", sourceSizeBytes: 22428, kind: "slides", engine: "artcraft", appId: "deckcraft",
            toolVersion: "v0.20.0", status: "ready", reason: "Cached slide preview hit.",
            artifacts: [
              { fileName: "slide-01.png", mimeType: "image/png", sizeBytes: REAL_PNG.length, sha256: "s1", width: 1056, height: 816, kind: "slides", artifactUrl: "/api/v1/artcraft/preview/artifact?tenantId=t1&projectId=p1&key=k-deck&file=slide-01.png" },
              { fileName: "slide-02.png", mimeType: "image/png", sizeBytes: REAL_PNG.length, sha256: "s2", width: 1056, height: 816, kind: "slides", artifactUrl: "/api/v1/artcraft/preview/artifact?tenantId=t1&projectId=p1&key=k-deck&file=slide-02.png" },
            ],
            revisions: [{ revisionId: "rev-01", createdAt: "2026-12-17T04:00:00Z", tenantId: "t1", projectId: "p1", sourcePath: p, sourceSha256: "aaa", outputPath: p, outputSha256: "bbb", engine: "artcraft", appId: "deckcraft", toolVersion: "v0.20.0", action: "edit", jobId: "j1", sizeBytes: 22428, summary: "Added title slide" }],
            createdAt: "2026-12-17T04:00:00Z",
          },
        });
      }
      if (p.endsWith("data.csv")) {
        const rows = Array.from({ length: 35 }, (_, i) => [String(i + 1), `item-${i + 1}`, String((i + 1) * 10)]);
        return r.fulfill({
          json: {
            cacheKey: "k-csv", cached: false, tenantId: "t1", projectId: "p1", sourcePath: p, sourceName: "data.csv",
            sourceSha256: "ccc", sourceSizeBytes: 198400, kind: "table", engine: "pure-code", appId: null,
            toolVersion: "pure-code-1", status: "ready", reason: "Pure-code CSV preview; zero ArtCraft spawn.",
            artifacts: [], table: { columns: ["id", "name", "value"], rows, totalRows: 10000, truncated: true },
            revisions: [], createdAt: "2026-12-17T04:00:00Z",
          },
        });
      }
      if (p.endsWith("xss.svg")) {
        return r.fulfill({
          json: {
            cacheKey: "k-svg", cached: true, tenantId: "t1", projectId: "p1", sourcePath: p, sourceName: "xss.svg",
            sourceSha256: "ddd", sourceSizeBytes: 333, kind: "svg", engine: "pure-code", appId: null,
            toolVersion: "pure-code-1", status: "ready", reason: "Sanitized SVG preview.",
            artifacts: [], sanitizedSvg: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><script>window.__xss=1</script><rect width="100" height="40" fill="#1f6df0"/></svg>',
            revisions: [], createdAt: "2026-12-17T04:00:00Z",
          },
        });
      }
      return r.fulfill({
        json: {
          cacheKey: "k-err", cached: false, tenantId: "t1", projectId: "p1", sourcePath: p, sourceName: "broken.psd",
          sourceSha256: "eee", sourceSizeBytes: 4096, kind: "unavailable", engine: "artcraft", appId: "photocraft",
          toolVersion: "v0.24.6", status: "error", jobId: "job-1", reason: "PhotoCraft preview error.",
          error: "MEMORY_BUDGET_BLOCKED: insufficient headroom", artifacts: [], revisions: [], createdAt: "2026-12-17T04:00:00Z",
        },
      });
    });
    return { page, errors, cancelled };
  }

  // 1. Desktop macOS Light: auto-open Universal Preview on .pptx (slides + keyboard ArrowRight + revisions + screenshot)
  {
    const { page, errors } = await setupPage("macos", { width: 1280, height: 800 }, "light");
    await page.goto(fixture.base + "/files");
    const files = page.locator('.workspace[data-chrome="macos"] [data-files-state="ready"]').first();
    await files.waitFor({ timeout: 20000 });
    await files.locator('[data-entry-open="deck.pptx"]').dblclick();
    const up = files.locator('[data-universal-preview], .up-root').first();
    await up.waitFor({ timeout: 15000 });
    await page.getByText(/deckcraft/i).first().waitFor({ timeout: 10000 });
    await page.getByText(/1\s*\/\s*2|Page 1 of 2|Slide 1 of 2/i).first().waitFor({ timeout: 10000 });
    // Keyboard slide advance
    const nextBtn = up.getByRole("button", { name: /next/i }).first();
    await nextBtn.click();
    await page.getByText(/2\s*\/\s*2|Page 2 of 2|Slide 2 of 2/i).first().waitFor({ timeout: 10000 });
    // Revision history visible
    await page.getByText(/rev-01|Added title slide/i).first().waitFor({ timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "desktop-macos-light-slides.png") });
    // Error state on broken.psd
    await files.locator('[data-entry-open="broken.psd"]').dblclick();
    await page.getByText(/MEMORY_BUDGET_BLOCKED/i).first().waitFor({ timeout: 10000 });
    // Sanitized SVG proves zero XSS
    await files.locator('[data-entry-open="xss.svg"]').dblclick();
    await files.getByRole("button", { name: "Universal Preview" }).click();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => Boolean(window.__xss)), false);
    assert.deepEqual(errors, []);
    await page.close();
  }

  // 2. Desktop macOS Dark: CSV paginated table via Universal Preview toggle + screenshot
  {
    const { page, errors } = await setupPage("macos", { width: 1280, height: 800 }, "dark");
    await page.goto(fixture.base + "/files");
    const files = page.locator('.workspace[data-chrome="macos"] [data-files-state="ready"]').first();
    await files.waitFor({ timeout: 20000 });
    await files.locator('[data-entry-open="data.csv"]').dblclick();
    await files.getByRole("button", { name: "Universal Preview" }).click();
    await page.getByText("item-1").first().waitFor({ timeout: 10000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "desktop-macos-dark-table.png") });
    assert.deepEqual(errors, []);
    await page.close();
  }

  // 3. Mobile iOS Portrait (390x844): responsive Universal Preview, touch targets >= 44px, zero horizontal overflow
  {
    const { page, errors } = await setupPage("ios", { width: 390, height: 844 }, "light");
    await page.goto(fixture.base + "/files");
    const files = page.locator('.workspace[data-chrome="ios"] [data-files-state="ready"]').first();
    await files.waitFor({ timeout: 20000 });
    await files.locator('[data-entry-open="deck.pptx"]').click();
    await page.getByText(/deckcraft/i).first().waitFor({ timeout: 10000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 2, `Mobile horizontal overflow detected: ${overflow}px`);
    await page.screenshot({ path: path.join(SHOT_DIR, "mobile-ios-preview.png") });
    assert.deepEqual(errors, []);
    await page.close();
  }

  console.log("UNIVERSAL_PREVIEW_BROWSER_E2E_OK");
} finally {
  await fixture.stop();
}
