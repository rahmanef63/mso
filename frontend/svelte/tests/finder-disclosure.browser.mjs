import assert from "node:assert/strict";
import { createServer } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { launchChromium } from "./_browser-launch.mjs";

// Mount the list alone with the same read-only callbacks as the primary pane.
const script = `
  import { mount } from "svelte";
  import List from "/src/lib/files/FilesListView.svelte";
  import "/src/styles.css";
  import "/src/lib/files/files.css";
  const entries = ["docs", "empty", "broken", "large", "a.txt"].map(name => ({
    name, kind: name.endsWith(".txt") ? "file" : "dir", size: 0,
  }));
  window.opened = [];
  mount(List, { target: document.querySelector(".entry-pane"), props: {
    entries, listing: entries, dirPath: "/root", uid: "files", variant: "finder",
    selectedNames: new Set(["a.txt"]), showHidden: false, busy: false,
    onSelectNames() {}, onNavigatePath(path) { window.opened.push(path); },
    onPreviewPath(path) { window.opened.push(path); },
  }});
`;
const server = await createServer({
  configFile: false, server: { host: "127.0.0.1", port: 0, hmr: false },
  plugins: [svelte({ configFile: false }), {
    name: "list-fixture",
    resolveId(id) { if (id === "/probe.js") return id; },
    load(id) { if (id === "/probe.js") return script; },
  }],
  optimizeDeps: { noDiscovery: true, include: [] },
});
let browser;
try {
  await server.listen();
  browser = await launchChromium();
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `
      <div class="files-shell is-finder" style="container:files-shell / inline-size; width:960px">
      <div class="entry-pane" style="height:340px;display:flex;flex-direction:column"></div></div>
      <script type="module" src="/probe.js"></script>` });
    if (url.pathname !== "/api/v1/fs/list") return route.continue();
    const path = url.searchParams.get("path");
    if (path.endsWith("/broken")) return route.fulfill({ status: 403, json: {} });
    const names = path.endsWith("/empty") ? [] : path.endsWith("/large")
      ? Array.from({ length: 2000 }, (_, i) => String(i) + ".txt") : [".hidden", "sub", "a.txt"];
    const entries = names.map(name => ({ name, kind: name === "sub" ? "dir" : "file", size: 0 }));
    return route.fulfill({ json: { path, entries, parent: "/root", roots: [] } });
  });
  await page.goto(origin);
  const row = path => page.locator('[data-finder-path="/root/' + path + '"]');
  const docs = row("docs"), chevron = docs.locator(".finder-chevron");
  await chevron.waitFor();
  const geometry = await docs.evaluate(el => [el, el.querySelector(".folder-glyph"), el.querySelector(".finder-chevron svg")]
    .map(node => [node.offsetWidth || node.getBoundingClientRect().width, node.getBoundingClientRect().height]));
  assert.equal(geometry[0][1], 20);
  assert.deepEqual(geometry.slice(1), [[18,18],[9,20]]);
  const checkbox = docs.locator(".entry-check");
  assert.equal(await checkbox.evaluate(el => getComputedStyle(el).opacity), "0");
  await checkbox.focus();
  assert.equal(await checkbox.evaluate(el => getComputedStyle(el).opacity), "1");
  await chevron.press("ArrowRight");
  const child = row("docs/a.txt");
  await child.waitFor();
  assert.equal(await row("docs/.hidden").count(), 0);
  assert.equal(await child.locator("input, [data-entry-menu]").count(), 0);
  assert.equal(await child.getAttribute("data-entry-row"), null);
  await chevron.press("ArrowRight");
  assert.ok(await row("docs/sub").locator(".entry-row").evaluate(el => el === document.activeElement));
  await page.keyboard.press("ArrowLeft");
  assert.ok(await docs.locator(".entry-row").evaluate(el => el === document.activeElement));
  await child.locator(".entry-row").dblclick();
  await row("docs/sub").locator(".entry-row").press("Enter");
  assert.deepEqual(await page.evaluate(() => window.opened), ["/root/docs/a.txt", "/root/docs/sub"]);
  await chevron.click();
  assert.equal(await child.count(), 0);
  for (const [path, text] of [["empty","Empty folder"], ["broken","Could not load folder"]]) {
    await row(path).locator(".finder-chevron").click();
    await row(path).getByText(text).waitFor();
  }
  await row("large").locator(".finder-chevron").click();
  await page.locator('[data-windowed="true"]').waitFor();
  assert.ok(await page.locator("li").count() < 100);
  await page.locator(".finder-table-shell").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await row("large/1999.txt").waitFor();
  assert.deepEqual(errors, []);
  console.log("Finder List geometry, focus, expansion, scoped child opens, empty/error and 2000-row scrolling verified.");
} finally {
  await browser?.close();
  await server.close();
}
