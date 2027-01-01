import assert from "node:assert/strict";
import { createServer } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { launchChromium } from "./_browser-launch.mjs";

// Mount the list alone with the same read-only callbacks as the primary pane.
const longName = "Quarterly review ".repeat(8) + "2027.txt";
const script = `
  import { mount } from "svelte";
  import { SvelteMap, SvelteSet } from "svelte/reactivity";
  import List from "/src/lib/files/FilesListView.svelte";
  import "/src/styles.css";
  import "/src/lib/files/files.css";
  const entries = ["docs", "empty", "broken", ${JSON.stringify(longName)}, "large", "a.txt"].map(name => ({
    name, kind: name.endsWith(".txt") ? "file" : "dir", size: 0, mtime: 1700000000000,
  }));
  window.opened = [];
  const selectedNames = new SvelteSet(["a.txt"]);
  const preview = new SvelteMap();
  window.closePreview = () => preview.clear();
  mount(List, { target: document.querySelector(".entry-pane"), props: {
    entries, listing: entries, dirPath: "/root", uid: "files", variant: "finder",
    selectedNames, showHidden: false, busy: false,
    onSelectNames(names) { selectedNames.clear(); for (const name of names) selectedNames.add(name); },
    onNavigatePath(path) { window.opened.push(path); },
    get previewPath() { return preview.get("path") ?? null; },
    get previewName() { return preview.get("path")?.split("/").pop() ?? null; },
    onPreviewPath(path) { window.opened.push(path); preview.set("path", path); },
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
  const metrics = () => docs.evaluate(el => {
    const box = selector => el.querySelector(selector).getBoundingClientRect();
    const kind = el.querySelector(".finder-cell-kind");
    return [box(".entry-label").left - el.getBoundingClientRect().left,
      box(".finder-cell-kind").width, parseFloat(getComputedStyle(kind).paddingRight),
      box(".entry-row").right <= box(".file-selection").left];
  });
  assert.deepEqual(await metrics(), [51, 140, 16, true]);
  // Header 4361:10590 has 19px cells inset 4px above and 5px below.
  // Keep the entire 28px button clickable, including below the divider.
  const columns = page.locator(".finder-list-head .finder-col-btn");
  const dividers = await columns.evaluateAll(buttons => buttons.slice(1).map(button => {
    const line = getComputedStyle(button, "::before");
    const { x, bottom, height } = button.getBoundingClientRect();
    return [height, line.top, line.bottom, line.width, line.height, document.elementFromPoint(x + 2, bottom - 2) === button];
  }));
  assert.deepEqual(dividers, Array(3).fill([28, "4px", "5px", "1px", "19px", true]));
  const long = row(longName);
  const labelBounds = () => long.evaluate(el => {
    const label = el.querySelector(".entry-label");
    const date = el.querySelector(".finder-cell-date");
    const text = label.getBoundingClientRect(), column = date.getBoundingClientRect();
    return { offset: text.left - el.getBoundingClientRect().left, gap: column.left - text.right,
      clipped: label.clientWidth < label.scrollWidth, ellipsis: getComputedStyle(label).textOverflow,
      dateInset: getComputedStyle(date).paddingLeft };
  });
  assert.deepEqual(await labelBounds(), { offset: 51, gap: 0, clipped: true, ellipsis: "ellipsis", dateInset: "8px" });
  assert.equal(await long.locator(".entry-row").getAttribute("title"), longName);
  await docs.hover();
  assert.deepEqual(await metrics(), [51, 140, 55, true]);
  await page.mouse.move(0, 0);
  // At the shell's maximum text scale the timestamp must still fit its column.
  const date = docs.locator(".finder-cell-date");
  assert.equal(await date.evaluate(el => el.clientWidth), 140);
  async function largerTargets() {
    const { targets, glyph, nextTop } = await docs.evaluate(el => {
      const box = selector => el.querySelector(selector).getBoundingClientRect().toJSON();
      const targets = [".finder-chevron", ".entry-row", ".file-selection", ".entry-menu-btn"].map(box);
      return { targets, glyph: box(".finder-chevron svg"), nextTop: el.nextElementSibling.getBoundingClientRect().top };
    });
    assert.deepEqual([glyph.width, glyph.height], [9, 20]);
    for (const [i, button] of targets.entries()) {
      assert.ok(button.height >= 24 && button.width >= 24, "larger list targets are at least 24px");
      assert.ok(button.bottom <= nextTop + 0.01, "target stays in its own row");
      if (i) assert.ok(targets[i - 1].right <= button.left + 0.01, "target hit areas do not intersect");
    }
  }
  await page.evaluate(() => document.documentElement.style.setProperty("--text-zoom", "1.209"));
  assert.ok(await date.evaluate(el => el.scrollWidth <= el.clientWidth));
  await largerTargets();
  assert.equal((await labelBounds()).gap, 0);
  await page.evaluate(() => document.documentElement.style.removeProperty("--text-zoom"));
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
  async function move(key, path) {
    await page.keyboard.press(key);
    const item = row(path).locator(".entry-row");
    await item.waitFor();
    assert.ok(await item.evaluate(el => el === document.activeElement), key + " focuses " + path);
    assert.deepEqual(await page.locator("li.selected").evaluateAll(items => items.map(el => el.dataset.finderPath)),
      ["/root/" + path], key + " selects that path alone");
    assert.ok(await item.evaluate(el => {
      const box = el.getBoundingClientRect(), table = el.closest(".finder-table-shell");
      return box.top >= table.querySelector(".finder-list-head").getBoundingClientRect().bottom - 1
        && box.bottom <= table.getBoundingClientRect().bottom + 1;
    }), key + " reveals the selected entry below the sticky header");
  }
  await move("ArrowDown", "docs/a.txt");
  assert.equal(await row("a.txt").locator(".entry-check").isChecked(), false);
  await move("ArrowDown", "empty");
  assert.equal(await row("empty").locator(".entry-check").isChecked(), true);
  await move("ArrowUp", "docs/a.txt");
  await move("ArrowUp", "docs/sub");
  await page.keyboard.press("ArrowRight");
  await row("docs/sub/a.txt").waitFor();
  await move("ArrowRight", "docs/sub/sub");
  await move("ArrowDown", "docs/sub/a.txt");
  await move("ArrowDown", "docs/a.txt");
  await move("ArrowUp", "docs/sub/a.txt");
  await move("ArrowLeft", "docs/sub");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  assert.ok(await docs.locator(".entry-row").evaluate(el => el === document.activeElement));
  await child.locator(".entry-row").dblclick();
  await row("docs/sub").locator(".entry-row").press("Enter");
  assert.deepEqual(await page.evaluate(() => window.opened), ["/root/docs/a.txt", "/root/docs/sub"]);
  const preview = child.getByRole("button", { name: "Preview /root/docs/a.txt", exact: true });
  await preview.click();
  assert.equal(await page.evaluate(() => window.opened.at(-1)), "/root/docs/a.txt");
  await page.evaluate(() => { document.activeElement.blur(); window.closePreview(); });
  assert.ok(await child.locator(".entry-row").evaluate(el => document.activeElement === el));
  await preview.press("Enter");
  await chevron.click();
  assert.equal(await child.count(), 0);
  assert.equal(await row("a.txt").locator(".entry-row").getAttribute("aria-pressed"), "false");
  await page.evaluate(() => window.closePreview());
  for (const [path, text] of [["empty","Empty folder"], ["broken","Could not load folder"]]) {
    await row(path).locator(".finder-chevron").click();
    await row(path).getByText(text).waitFor();
  }
  await row("large").locator(".finder-chevron").click();
  await page.locator('[data-windowed="true"]').waitFor();
  assert.ok(await page.locator("li").count() < 100);
  await page.locator(".finder-table-shell").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await row("large/1999.txt").waitFor();
  await row("large/1999.txt").locator(".entry-row").focus();
  await move("ArrowDown", "a.txt");
  await move("ArrowUp", "large/1999.txt");
  await move("ArrowLeft", "large");
  await move("ArrowRight", "large/0.txt");
  await move("End", "a.txt");
  await move("Home", "docs");
  assert.ok(await page.locator("li").count() < 100);
  for (const media of [{ contrast: "more" }, { forcedColors: "active", contrast: "no-preference" }]) {
    await page.emulateMedia(media);
    await largerTargets();
    await page.waitForFunction(() => document.querySelector(".entry-list").scrollHeight >= 2000 * 24);
    await move("End", "a.txt");
    await move("ArrowUp", "large/1999.txt");
    await move("ArrowLeft", "large");
    await move("ArrowRight", "large/0.txt");
    await move("Home", "docs");
    assert.ok(await page.locator("li").count() < 100);
  }
  await page.emulateMedia({ forcedColors: "none", contrast: "no-preference" });
  await page.waitForFunction(() => document.querySelector(".entry-list").scrollHeight < 2000 * 21);
  assert.equal((await docs.boundingBox()).height, 20);
  await move("End", "a.txt");
  await move("Home", "docs");
  assert.deepEqual(errors, []);
  console.log("Finder List geometry, focus, expansion, scoped child opens, empty/error and 2000-row scrolling verified.");
} finally {
  await browser?.close();
  await server.close();
}
