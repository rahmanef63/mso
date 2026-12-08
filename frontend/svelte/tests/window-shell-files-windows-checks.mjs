// Windows Files containment assertions, split from the journey setup.

import assert from "node:assert/strict";
import { ENTRY_COUNT, delay } from "./window-shell-files-windows-fixtures.mjs";

export async function runEmptyChecks({ page, measure, check }) {
  const empty = await measure(page);
  assert.ok(empty.shell && empty.body && empty.status && empty.commandBar && empty.main,
    "Files Explorer shell, window body, command bar, status bar and files-main must all render");

  await check("empty: Files shell is a direct child of an edge-to-edge .win-body", async () => {
    const direct = await page.locator(".win-body.edge-to-edge > .files-shell.is-explorer").count();
    assert.equal(direct, 1, `expected one edge-to-edge Files root, found ${direct}`);
  });

  await check("empty: .files-shell fills the window body height", async () => {
    assert.ok(
      empty.shell.height >= empty.body.height - 1,
      `.files-shell is ${empty.shell.height}px inside a ${empty.body.height}px .win-body`,
    );
    assert.ok(
      empty.shell.bottom <= empty.body.bottom + 1,
      `.files-shell bottom ${empty.shell.bottom} overflows .win-body bottom ${empty.body.bottom}`,
    );
  });

  await check("empty: status bar stays inside the window body", async () => {
    assert.ok(
      empty.status.bottom <= empty.body.bottom + 1,
      `.explorer-statusbar bottom ${empty.status.bottom} exceeds .win-body bottom ${empty.body.bottom}`,
    );
    assert.ok(empty.statusVisible, "status bar is clipped out of the window");
  });

  await check("empty: no blank strip below the status bar", async () => {
    const strip = Math.round((empty.shell.bottom - empty.status.bottom) * 10) / 10;
    const windowStrip = Math.round((empty.body.bottom - empty.status.bottom) * 10) / 10;
    assert.ok(strip >= 0, `status bar overhangs the shell by ${-strip}px`);
    assert.ok(strip <= 12, `${strip}px of shell remains below the status bar`);
    assert.ok(windowStrip <= 12, `${windowStrip}px of blank window body remains below the status bar`);
  });

  await check("empty: command bar stays inside the window body", async () => {
    assert.ok(
      empty.commandBar.top >= empty.body.top - 1 && empty.commandBar.bottom <= empty.body.bottom + 1,
      `command bar ${empty.commandBar.top}..${empty.commandBar.bottom} is outside `
        + `.win-body ${empty.body.top}..${empty.body.bottom}`,
    );
  });

  await check("empty: .win-body does not own the scrollbar", async () => {
    assert.ok(empty.bodyScroll, ".win-body not found");
    assert.ok(
      empty.bodyScroll.scrollHeight <= empty.bodyScroll.clientHeight + 1,
      `.win-body scrollHeight ${empty.bodyScroll.scrollHeight} > clientHeight ${empty.bodyScroll.clientHeight}`,
    );
  });

  await check("empty: document has no overflow", async () => {
    assert.ok(
      empty.doc.scrollWidth <= empty.doc.clientWidth + 1 && empty.doc.scrollHeight <= empty.doc.clientHeight + 1,
      `document overflow ${empty.doc.scrollWidth}x${empty.doc.scrollHeight} `
        + `vs ${empty.doc.clientWidth}x${empty.doc.clientHeight}`,
    );
  });
}

export async function runFullChecks({ page, measure, check }) {
  await page.locator(".explorer-cmdbar").getByRole("button", { name: "Refresh", exact: true }).click();
  await page.waitForFunction(
    (count) => document.querySelectorAll(".files-shell .entry-row").length === count,
    ENTRY_COUNT,
    { timeout: 20_000 },
  );
  await delay(400);

  const full = await measure(page);
  assert.ok(full.shell && full.body && full.status && full.commandBar && full.main,
    "Files Explorer shell, window body, command bar, status bar and files-main must all render");

  await check(`full: ${ENTRY_COUNT} rows render in the Explorer list`, async () => {
    const rows = await page.locator(".files-shell .entry-row").count();
    assert.equal(rows, ENTRY_COUNT, `expected ${ENTRY_COUNT} rows, found ${rows}`);
  });

  await check("full: .files-shell still fills the window body height", async () => {
    assert.ok(
      full.shell.height >= full.body.height - 1,
      `.files-shell is ${full.shell.height}px inside a ${full.body.height}px .win-body`,
    );
    assert.ok(
      full.shell.bottom <= full.body.bottom + 1,
      `.files-shell bottom ${full.shell.bottom} overflows .win-body bottom ${full.body.bottom}`,
    );
  });

  await check("full: .files-main owns the vertical scroll", async () => {
    assert.ok(full.mainScroll, ".files-main not found");
    assert.ok(
      full.mainScroll.scrollHeight > full.mainScroll.clientHeight,
      `.files-main scrollHeight ${full.mainScroll.scrollHeight} <= clientHeight ${full.mainScroll.clientHeight}`,
    );
  });

  await check("full: .win-body does not own the scrollbar", async () => {
    assert.ok(full.bodyScroll, ".win-body not found");
    assert.ok(
      full.bodyScroll.scrollHeight <= full.bodyScroll.clientHeight + 1,
      `.win-body scrollHeight ${full.bodyScroll.scrollHeight} > clientHeight ${full.bodyScroll.clientHeight}`,
    );
  });

  await check("full: command bar stays inside the window body", async () => {
    assert.ok(
      full.commandBar.top >= full.body.top - 1 && full.commandBar.bottom <= full.body.bottom + 1,
      `command bar ${full.commandBar.top}..${full.commandBar.bottom} is outside `
        + `.win-body ${full.body.top}..${full.body.bottom}`,
    );
  });

  await check("full: status bar stays visible at the bottom of the window", async () => {
    assert.ok(
      full.status.bottom <= full.body.bottom + 1,
      `.explorer-statusbar bottom ${full.status.bottom} exceeds .win-body bottom ${full.body.bottom}`,
    );
    assert.ok(full.statusVisible, "status bar is clipped out of the window");
    const strip = Math.round((full.shell.bottom - full.status.bottom) * 10) / 10;
    const windowStrip = Math.round((full.body.bottom - full.status.bottom) * 10) / 10;
    assert.ok(strip <= 12, `${strip}px of shell remains below the status bar`);
    assert.ok(windowStrip <= 12, `${windowStrip}px of blank window body remains below the status bar`);
  });

  await check("full: document has no overflow", async () => {
    assert.ok(
      full.doc.scrollWidth <= full.doc.clientWidth + 1 && full.doc.scrollHeight <= full.doc.clientHeight + 1,
      `document overflow ${full.doc.scrollWidth}x${full.doc.scrollHeight} `
        + `vs ${full.doc.clientWidth}x${full.doc.clientHeight}`,
    );
  });

  await check("full: status bar survives scrolling the entry list to the bottom", async () => {
    await page.locator(".files-main").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await delay(150);
    const scrolled = await measure(page);
    assert.ok(scrolled.statusVisible, "status bar is clipped after scrolling the entry list");
    assert.ok(
      scrolled.status.bottom <= scrolled.body.bottom + 1,
      `.explorer-statusbar bottom ${scrolled.status.bottom} exceeds .win-body bottom ${scrolled.body.bottom} `
        + "after scrolling",
    );
    assert.ok(
      scrolled.mainScroll.scrollHeight > scrolled.mainScroll.clientHeight,
      "entry list stopped scrolling after the status bar check",
    );
  });
}
