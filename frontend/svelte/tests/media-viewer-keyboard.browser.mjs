import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";
import { startMediaKeyboardFixture } from "./media-keyboard-fixture/server-helper.mjs";

// Two real MediaViewerApp instances in two shell-like frames. Only the frame
// marked data-focused="true" may page on ArrowLeft/ArrowRight, matching v1's
// useFocusedHotkey(winId, ...) scoping. File listing is stubbed in the fixture.

const fixture = await startMediaKeyboardFixture();
let browser;
const passed = [];
try {
  browser = await launchChromium();
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const current = (id) =>
    page.evaluate((t) => document.querySelector(`[data-testid="${t}"] .mv-frame.current`)?.getAttribute("title") ?? null, id);
  const waitTitle = (id, title, timeout = 10_000) =>
    page.waitForFunction(
      ([t, expected]) => document.querySelector(`[data-testid="${t}"] .mv-frame.current`)?.getAttribute("title") === expected,
      [id, title],
      { timeout },
    );

  await page.goto(`${fixture.base}/index.html`);
  await waitTitle("frame-left", "/media/one.png", 20_000);
  await waitTitle("frame-right", "/media/three.png", 20_000);
  assert.equal(await current("frame-left"), "/media/one.png");
  assert.equal(await current("frame-right"), "/media/three.png");

  // 1. Same-window behaviour: the focused viewer pages, the other does not.
  await page.keyboard.press("ArrowRight");
  await waitTitle("frame-left", "/media/two.png");
  assert.equal(await current("frame-left"), "/media/two.png");
  assert.equal(await current("frame-right"), "/media/three.png", "unfocused viewer must not page");
  passed.push("two viewers: ArrowRight pages only the focused frame (one -> two), sibling stays three");

  // 2. Switching focus keeps working, and now only the other window pages.
  await page.click('[data-testid="focus-right"]');
  await page.keyboard.press("ArrowRight");
  await waitTitle("frame-right", "/media/notes.txt");
  assert.equal(await current("frame-right"), "/media/notes.txt", "focused viewer advances to its next sibling");
  assert.equal(await current("frame-left"), "/media/two.png", "previously focused viewer must not page");
  passed.push("two viewers: focus moves to the right frame, arrows follow it and left stays put");

  // 3. Input guard survives the scoping change.
  await page.click('[data-testid="focus-left"]');
  await page.locator('[data-testid="frame-left"] #media-path-input').click();
  await page.keyboard.press("ArrowRight");
  await delay(300);
  assert.equal(await current("frame-left"), "/media/two.png", "arrows inside the path input must not page");
  passed.push("input guard: ArrowRight in the path field leaves the selection alone");

  // 4. Minimize/unfocus while another app is focused, then restore.
  await page.click('[data-testid="focus-left"]');
  await page.click('[data-testid="minimize-left"]');
  assert.equal(await page.$eval('[data-testid="frame-left"]', (el) => el.hidden), true, "minimized frame must be hidden");
  await page.keyboard.press("ArrowRight");
  await delay(300);
  assert.equal(await current("frame-left"), "/media/two.png", "a minimized viewer must not page");
  assert.equal(await current("frame-right"), "/media/notes.txt", "sibling viewer must not page either");

  await page.click('[data-testid="restore-left"]');
  await page.keyboard.press("ArrowRight");
  await waitTitle("frame-left", "/media/three.png");
  assert.equal(await current("frame-left"), "/media/three.png", "restored viewer pages again");
  passed.push("minimize/restore: unfocused+hidden viewer ignores arrows, restored focused viewer pages");

  // 5. Markdown uses the vetted block parser: structure, no HTML, no network elements.
  await page.click('[data-testid="frame-left"] .mv-frame[title="/media/notes.md"]');
  assert.equal(await page.inputValue('[data-testid="frame-left"] #media-path-input'), "/media/notes.md");
  await page.waitForFunction(() => document.querySelector('[data-testid="frame-left"] .mv-markdown') !== null, null, { timeout: 10_000 });
  const md = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="frame-left"]');
    const root = frame?.querySelector(".mv-markdown");
    return {
      headings: [...(frame?.querySelectorAll(".mv-md-heading") ?? [])].map((el) => el.textContent),
      items: [...(frame?.querySelectorAll(".mv-md-list li") ?? [])].map((el) => el.textContent),
      codeBlocks: [...(frame?.querySelectorAll(".mv-md-code") ?? [])].map((el) => el.textContent),
      strong: frame?.querySelectorAll(".mv-md-list strong").length ?? 0,
      inlineCode: frame?.querySelectorAll(".mv-md-list code").length ?? 0,
      scriptElements: root?.querySelectorAll("script").length ?? 0,
      anchors: root?.querySelectorAll("a").length ?? 0,
      linkLabels: [...(frame?.querySelectorAll(".mv-md-link") ?? [])].map((el) => el.textContent),
      text: root?.textContent ?? "",
    };
  });
  assert.deepEqual(md.headings, ["Notes", "Details"]);
  assert.deepEqual(md.items, ["first bold item", "second code item"]);
  assert.ok(md.codeBlocks[0]?.includes("const x = 1;"), "fenced code becomes a code block");
  assert.equal(md.strong, 1);
  assert.equal(md.inlineCode, 1);
  assert.equal(md.scriptElements, 0, "markdown must not create script elements");
  assert.equal(md.anchors, 0, "links render as labels, not network-capable anchors");
  assert.deepEqual(md.linkLabels, ["link"]);
  assert.ok(md.text.includes("Literal <script>alert(1)</script> stays text"));
  assert.equal(await page.getByText("No browser can render").count(), 0);
  passed.push("markdown: headings/list/code structure rendered as text nodes, zero HTML/anchors");

  // 6. HTML is shown as escaped source: no frame, so no remote resource can load.
  await page.click('[data-testid="frame-left"] .mv-frame[title="/media/page.html"]');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="frame-left"] pre.mv-text')?.textContent?.includes("<h1>Synthetic HTML</h1>"),
    null,
    { timeout: 10_000 },
  );
  const htmlState = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="frame-left"]');
    const pre = frame?.querySelector("pre.mv-text");
    return {
      iframes: frame?.querySelectorAll("iframe").length ?? 0,
      imgs: frame?.querySelectorAll(".mv-stage img, .mv-stage iframe[src]").length ?? 0,
      literalSource: pre?.textContent?.includes("<h1>Synthetic HTML</h1>") ?? false,
      headingElements: frame?.querySelectorAll(".mv-stage h1").length ?? 0,
    };
  });
  assert.equal(htmlState.iframes, 0, "HTML must not render in a frame");
  assert.equal(htmlState.imgs, 0, "HTML preview must not create network-capable elements");
  assert.equal(htmlState.headingElements, 0, "HTML markup must stay text, not become DOM");
  assert.equal(htmlState.literalSource, true);
  passed.push("html: escaped source only, no frame or active element to load remote resources");

  // 7. Transport cap: a 640 KiB chunked body with no Content-Length stops at 512 KiB.
  await page.click('[data-testid="frame-left"] .mv-frame[title="/media/big.txt"]');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="frame-left"] pre.mv-text')?.textContent?.length === 512 * 1024,
    null,
    { timeout: 15_000 },
  );
  assert.equal(await page.$eval('[data-testid="frame-left"] pre.mv-text', (el) => el.textContent?.length ?? 0), 512 * 1024);
  assert.equal(await page.getByText("Showing the first 512 KiB").count(), 1);
  passed.push("transport: chunked body without Content-Length stops at 512 KiB");

  // 8. CSV table: quoted separator/newline and doubled quotes, cells escaped.
  await page.click('[data-testid="frame-left"] .mv-frame[title="/media/table.csv"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="frame-left"] .mv-table tr') !== null, null, { timeout: 10_000 });
  const csvState = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="frame-left"]');
    const rows = [...(frame?.querySelectorAll(".mv-table tr") ?? [])];
    return {
      rows: rows.length,
      cells: rows.map((row) => [...row.querySelectorAll("td")].map((td) => td.textContent)),
      boldElements: frame?.querySelectorAll(".mv-table b").length ?? 0,
    };
  });
  assert.equal(csvState.rows, 3);
  assert.deepEqual(csvState.cells[1], ["Ada, A.", "line1\nline2"]);
  assert.equal(csvState.cells[2]?.[0], "<b>bold</b>");
  assert.equal(csvState.cells[2]?.[1], 'say "hi"');
  assert.equal(csvState.boldElements, 0, "cell text must never become HTML");
  passed.push("csv: quoted comma/newline parsed, escaped cell text, no HTML from cells");

  // 9. CSV row cap: 600 rows stop at 500 with an indication.
  await page.click('[data-testid="frame-left"] .mv-frame[title="/media/large.csv"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="frame-left"] .mv-table tr').length === 500, null, { timeout: 10_000 });
  assert.equal(await page.getByText("Showing the first 500 rows").count(), 1);
  passed.push("csv: 600-row file renders the first 500 rows with a truncation note");

  // 10. BOM: the invisible BOM must not become part of the first visible cell.
  await page.click('[data-testid="frame-left"] .mv-frame[title="/media/bom.csv"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="frame-left"] .mv-table tr').length === 2, null, { timeout: 10_000 });
  const firstCell = await page.$eval('[data-testid="frame-left"] .mv-table tr:first-child td:first-child', (el) => el.textContent);
  assert.equal(firstCell, "name");
  assert.equal(firstCell?.codePointAt(0), 0x6e, "no BOM code point in the visible cell");
  passed.push("csv BOM: header cell shows name, not a zero-width BOM prefix");

  // 11. Markdown display budget: 600 heading blocks render 500 plus a notice.
  await page.click('[data-testid="frame-left"] .mv-frame[title="/media/big.md"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="frame-left"] .mv-md-more') !== null, null, { timeout: 10_000 });
  const budgetState = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="frame-left"] .mv-markdown');
    return {
      headings: root?.querySelectorAll(".mv-md-heading").length ?? 0,
      note: root?.querySelector(".mv-md-more")?.textContent?.trim() ?? "",
    };
  });
  assert.equal(budgetState.headings, 500);
  assert.match(budgetState.note, /first 500 blocks/i);
  passed.push("markdown budget: 600 blocks render 500 with a visible truncation notice");

  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  for (const line of passed) console.log(`PASS ${line}`);
  console.log(`PASS browser checks: ${passed.length}/11`);
} finally {
  await browser?.close().catch(() => {});
  await fixture.stop();
}
