import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as net } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Files -> PDF handoff end-to-end on the 98ce83c4 candidate: the row must not be read
// as text, "Open in Media Viewer" must appear, and the viewer must frame the raw PDF.
// Markdown must keep its text preview. Synthetic backend only.

const owner = { authenticated: true, deviceId: "fx", deviceLabel: "Fixture", role: "owner" };
const readPaths = [];
const backend = createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  res.setHeader("Cache-Control", "no-store");
  if (u.pathname === "/api/auth/me") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(owner)); }
  if (u.pathname === "/api/v1/sys/stats") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ cpu: { pct: 1, cores: 2 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 })); }
  if (u.pathname === "/api/v1/fs/list") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ path: "/home/demo", parent: "/home", entries: [ { name: "doc.pdf", kind: "file", size: 80, ext: "pdf", mime: "application/pdf" }, { name: "notes.md", kind: "file", size: 40, ext: "md", mime: "text/markdown" } ] })); }
  if (u.pathname === "/api/v1/fs/read") { readPaths.push(u.searchParams.get("path") ?? ""); res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify("# notes body")); }
  if (u.pathname === "/api/v1/fs/raw") {
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Accept-Ranges", "bytes");
    return res.end(Buffer.from("%PDF-1.4\nfixture\n%%EOF"));
  }
  res.setHeader("Content-Type", "application/json");
  res.end("{}");
});

let browser; let preview;
try {
  backend.listen(0, "127.0.0.1"); await once(backend, "listening");
  const probe = net(); probe.listen(0, "127.0.0.1"); await once(probe, "listening"); const port = probe.address().port; await new Promise((r) => probe.close(r));
  preview = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: process.cwd(), env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` }, stdio: ["ignore", "pipe", "pipe"] });
  const base = `http://127.0.0.1:${port}`;
  let up = false; for (let i = 0; i < 200; i += 1) { try { up = (await fetch(base)).ok; } catch { /* start */ } if (up) break; await delay(100); }
  assert.ok(up, "preview did not start");
  browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await page.addInitScript(() => localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios" })));
  await page.goto(base);
  for (let i = 0; i < 100; i += 1) { if (await page.evaluate(() => Boolean(document.querySelector(".dock-shell")))) break; await delay(200); }
  await page.locator('nav[aria-label="Workspace apps"]').getByRole("button", { name: "Open Files" }).click();
  const pdf = page.locator('[data-entry-open="doc.pdf"]');
  await pdf.waitFor({ timeout: 8000 });

  // Markdown unaffected: text preview, no pdf frame.
  await page.locator('[data-entry-open="notes.md"]').dblclick();
  await page.getByText("notes body").first().waitFor({ timeout: 8000 });
  assert.equal(await page.locator("iframe").count(), 0, "Markdown should not frame anything");

  // PDF: no text read for the pdf path, handoff button present, viewer frames the raw URL.
  // One desktop click selects the row. Opening it requires a double click or Enter.
  await pdf.click();
  await page.locator('[data-entry-row="doc.pdf"].selected').waitFor({ timeout: 8000 });
  await pdf.press("Enter");
  await page.getByRole("button", { name: "Open in Media Viewer" }).waitFor({ timeout: 8000 });
  assert.equal(readPaths.some((p) => p.endsWith("doc.pdf")), false, "PDF was read as text");
  await page.getByRole("button", { name: "Open in Media Viewer" }).click();
  let frame = null;
  for (let i = 0; i < 50 && !frame; i += 1) {
    frame = await page.evaluate(() => {
      const f = document.querySelector("iframe");
      return f ? { src: f.getAttribute("src") ?? "", title: f.getAttribute("title") ?? "" } : null;
    });
    if (!frame) await delay(200);
  }
  assert.ok(frame, "no PDF frame after the handoff");
  assert.match(frame.src, /\/api\/v1\/fs\/raw\?path=.*doc\.pdf/, `frame src ${frame.src}`);
  console.log("PASS files pdf: markdown text intact, pdf not read as text, viewer frame from raw URL");
} finally {
  await browser?.close();
  if (preview && preview.exitCode === null) { preview.kill("SIGTERM"); await once(preview, "exit"); }
  backend.closeAllConnections(); backend.close();
}
