// Click selects, double click opens, a drag on empty space draws a selection box, and rows move by drag.
import assert from "node:assert/strict";
import { checkWindowGrip, checkExternalDrop, checkLastRow } from "./files-window-ownership.mjs";
import { checkTabletSearch, checkPhoneSearch } from "./files-search-checks.mjs";
import { startFixture } from "./window-shell-files-windows-fixtures.mjs";

const root = "/home/fixture";
const listing = {
  [root]: [
    { name: "docs", kind: "dir", size: 0 }, { name: "photos", kind: "dir", size: 0 },
    { name: "a.txt", kind: "file", size: 10 }, { name: "b.txt", kind: "file", size: 20 }, { name: "c.txt", kind: "file", size: 30 },
  ],
  [`${root}/docs`]: [{ name: "inside.txt", kind: "file", size: 5 }],
  [`${root}/photos`]: [],
};

const fixture = await startFixture();
async function open(shell, extra = {}, tree = listing) {
  const phone = shell === "ios" || shell === "android";
  const context = await fixture.browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 850 }, reducedMotion: "reduce", serviceWorkers: "block", ...extra,
  });
  const page = await context.newPage();
  const errors = [], moves = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((override) => {
    localStorage.setItem("mso:onboarding:v1", "done");
    localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", override }));
  }, shell);
  await page.route("**/api/v1/fs/list**", (route) => {
    const asked = new URL(route.request().url()).searchParams.get("path") ?? "~";
    const path = tree[asked] ? asked : root;
    return route.fulfill({ json: { path, parent: path === root ? null : root, roots: [{ label: "Home", path: root }], entries: tree[path] } });
  });
  await page.route("**/api/v1/fs/{move,rename,copy}", (route) => {
    moves.push({ op: new URL(route.request().url()).pathname.split("/").pop(), ...route.request().postDataJSON() });
    return route.fulfill({ json: { ok: true } });
  });
  // The mover asks whether the destination exists before it moves anything.
  await page.route("**/api/v1/fs/usage**", (route) => (route.request().url().includes("photos%2F")
    ? route.fulfill({ status: 404, json: {} }) : route.fulfill({ json: { kind: "disk", used: 1, total: 4, ratio: 0.25 } })));
  await page.route("**/api/v1/fs/read**", (route) => route.fulfill({ json: "hello" }));
  await page.goto(fixture.base + "/files");
  const files = page.locator(`.workspace[data-chrome="${shell}"] [data-files-state="ready"]`).first();
  await files.waitFor({ timeout: 20_000 });
  const row = (name) => files.locator(`[data-entry-open="${name}"]`);
  const selected = () => files.locator("[data-entry-row].selected").evaluateAll((els) => els.map((el) => el.dataset.entryRow));
  assert.equal(await page.locator(".win-pin-btn, .win-pin-slot").count(), 0);
  return { context, page, files, row, selected, errors, moves };
}

async function views(shell) {
  const t = await open(shell);
  const frame = t.page.locator('.win-frame[data-win-app="files"]');
  await checkWindowGrip(t, frame, shell);
  await checkExternalDrop(t, frame, root);
  const show = async (view) => {
    if (shell === "windows") await t.files.getByRole("button", { name: "View", exact: true }).click();
    await t.files.getByRole("button", { name: view, exact: true }).first().click();
    if (shell === "windows") await t.page.keyboard.press("Escape");
  };
  for (const view of ["List", "Icons", "Details", "Tree"]) {
    await show(view);
    await t.row("docs").waitFor();
    await t.row("docs").click();
    assert.deepEqual(await t.selected(), ["docs"], `${shell} ${view}: one click selects`);
    await t.page.waitForTimeout(650);
    assert.equal(await t.row("docs").count(), 1, `${shell} ${view}: one click must not open`);
    await t.row("a.txt").click({ modifiers: ["Shift"] });
    assert.deepEqual((await t.selected()).sort(), ["a.txt", "docs", "photos"], `${shell} ${view}: shift click selects a range`);
    await t.row("photos").click({ modifiers: ["Control"] });
    assert.deepEqual((await t.selected()).sort(), ["a.txt", "docs"], `${shell} ${view}: ctrl click toggles`);
    await t.page.waitForTimeout(550);
    await t.row("docs").dblclick();
    await t.row("inside.txt").waitFor();
    await t.files.getByRole("button", { name: "Go to parent folder" }).click();
    await t.row("docs").waitFor();
    console.log(`PASS ${shell} ${view} click and double click`);
  }
  await show("List");

  // Selection box: from the empty space under the list up over the last two files.
  await t.row("b.txt").click();
  const last = await t.files.locator('[data-entry-row="c.txt"]').boundingBox();
  const prev = await t.files.locator('[data-entry-row="b.txt"]').boundingBox();
  await t.page.mouse.move(last.x + last.width - 60, last.y + last.height + 60);
  await t.page.mouse.down();
  await t.page.mouse.move(last.x + 120, prev.y + prev.height / 2, { steps: 6 });
  assert.equal(await t.page.locator(".select-band").count(), 1, `${shell}: the box is drawn`);
  await t.page.mouse.up();
  assert.deepEqual((await t.selected()).sort(), ["b.txt", "c.txt"], `${shell}: the box selects what it touches`);
  assert.equal(await t.page.locator(".select-band").count(), 0);

  const position = await frame.boundingBox();
  // Drag both onto a folder: they move together, and never into the folder they are already in.
  await t.files.locator('[data-entry-row="b.txt"] [data-drag-handle]').first().dragTo(t.files.locator('[data-entry-row="photos"]'));
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 40 && t.moves.length < 2; i += 1) await t.page.waitForTimeout(100);
  });
  assert.equal(t.moves.length, 2, JSON.stringify(t.moves));
  assert.deepEqual(await frame.boundingBox(), position, "moving files leaves the window where it was");
  assert.ok(t.moves.every((m) => JSON.stringify(m).includes(`${root}/photos/`)), JSON.stringify(t.moves));

  // Empty space clears; the arrow keys select and Enter opens.
  await t.row("a.txt").click();
  await t.page.mouse.click(last.x + last.width - 60, last.y + last.height + 60);
  assert.deepEqual(await t.selected(), [], `${shell}: empty space clears the selection`);
  await t.row("photos").focus();
  await t.page.keyboard.press("ArrowUp");
  assert.deepEqual(await t.selected(), ["docs"]);
  await t.page.keyboard.press("Enter");
  await t.row("inside.txt").waitFor();

  // A file dropped on another app opens there.
  const data = await t.page.evaluateHandle(() => new DataTransfer());
  await t.files.locator('[data-entry-row="inside.txt"]').dispatchEvent("dragstart", { dataTransfer: data });
  await t.page.keyboard.press("Control+k");
  await t.page.getByRole("dialog").getByRole("combobox").or(t.page.getByRole("dialog").getByRole("searchbox")).or(t.page.getByRole("dialog").getByRole("textbox")).first().fill("Code Editor");
  await t.page.keyboard.press("Enter");
  const editor = t.page.locator("[data-editor-state]").first();
  await editor.waitFor();
  for (const type of ["dragover", "drop"]) await editor.dispatchEvent(type, { dataTransfer: data });
  await editor.locator('[role="tab"]', { hasText: "inside.txt" }).waitFor({ timeout: 5000 });
  assert.deepEqual(t.errors, []);
  await t.context.close();
  console.log(`PASS ${shell} selection box, drag to folder, keyboard`);
}

// Resizing the same Files window must preserve both its controller and its query.
async function adapt() {
  const t = await open("ios", { viewport: { width: 1210, height: 834 } });
  try {
    const shell = t.page.locator(".files-shell");
    const sidebar = shell.locator(".files-sidebar");
    const list = shell.locator(".entry-list");
    const box = shell.getByRole("searchbox");
    const check = async (rail, width) => {
      assert.equal(await shell.count(), 1);
      assert.equal((await sidebar.boundingBox())?.width ?? 0, rail);
      assert.equal((await list.boundingBox()).width, width);
      assert.equal((await list.locator(".entry-item").first().boundingBox()).height, 68);
      assert.match(await list.locator(".touch-detail").first().innerText(), /Folder/);
      assert.equal(await list.locator(".entry-check").count(), 0);
      assert.equal(await shell.evaluate((el) => el.clientWidth), t.page.viewportSize().width);
      assert.equal(await shell.evaluate((el) => el.scrollWidth === el.clientWidth), true);
    };
    await sidebar.waitFor({ timeout: 8000 });
    await check(320, 648);
    await checkTabletSearch(t, shell, box);
    await t.row("docs").waitFor({ state: "hidden" });
    await t.page.setViewportSize({ width: 402, height: 874 });
    await sidebar.waitFor({ state: "hidden" });
    await check(0, 362);
    const cancel = shell.getByRole("button", { name: "Cancel search" });
    assert.ok((await cancel.boundingBox()).height >= 48);
    assert.equal((await box.boundingBox()).height, 48);
    await box.blur();
    assert.ok((await box.boundingBox()).width > 250, "a filter stays readable after focus leaves the search box");
    assert.equal(await box.evaluate((el) => getComputedStyle(el).color !== "rgba(0, 0, 0, 0)"), true);
    assert.equal(await box.inputValue(), "photos");
    assert.equal(await list.locator(".entry-item").count(), 1);
    await t.page.setViewportSize({ width: 1210, height: 834 });
    await sidebar.waitFor();
    assert.equal(await box.inputValue(), "photos");
    await check(320, 648);
    await box.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    assert.equal(await box.inputValue(), "photos");
    await box.press("Escape");
    assert.equal(await box.inputValue(), "");
    await t.row("docs").waitFor();
    assert.deepEqual(t.errors, []);
    console.log("PASS one iOS Files window keeps its query and adapts between tablet and phone");
  } finally {
    await t.context.close();
  }
}

async function phone(shell) {
  const t = await open(shell, { hasTouch: true, isMobile: true });
  if (shell === "ios") {
    await checkPhoneSearch(t);
    const card = await t.files.locator(".entry-list").boundingBox();
    assert.equal(card.x, 20);
    assert.equal(card.width, t.page.viewportSize().width - 40);
    const first = t.files.locator("[data-entry-open]").first();
    const sort = t.files.locator(".touch-sort");
    await sort.tap();
    assert.equal(await first.getAttribute("data-entry-open"), "photos");
    await sort.tap();
    assert.equal(await first.getAttribute("data-entry-open"), "docs");
    await t.files.locator(".touch-select").tap();
    await t.row("docs").tap();
    assert.deepEqual(await t.selected(), ["docs"]);
    await t.files.locator(".touch-select").tap();
    assert.deepEqual(await t.selected(), []);
  }
  await t.row("docs").tap();
  await t.row("inside.txt").waitFor();
  assert.deepEqual(t.errors, []);
  await t.context.close();
  console.log(`PASS ${shell} a tap opens`);
}

try {
  const runs = await Promise.allSettled([views("macos"), views("windows"), phone("ios"), phone("android"), adapt()]);
  for (const run of runs) if (run.status === "rejected") { console.error(run.reason); process.exitCode = 1; }
  for (const shell of ["macos", "ios"]) {
    const entries = Array.from({ length: 58 }, (_, i) => ({ name: "Team " + String(i + 1).padStart(2, "0"), kind: "dir", size: 0 }));
    const t = await open(shell, { hasTouch: shell === "ios" }, { [root]: entries });
    try { await checkLastRow(t, shell); }
    finally { await t.context.close(); }
  }
} finally {
  await fixture.stop();
}
