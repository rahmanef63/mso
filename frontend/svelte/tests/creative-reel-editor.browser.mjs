import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, readFileSync } from "node:fs";

import { setTimeout as delay } from "node:timers/promises";

import { launchChromium } from "./_browser-launch.mjs";
import { ensureBuild, startVitePreview } from "./_os-matrix-servers.mjs";

// Demo shell (?demo=1) owns its own fixture data, so no synthetic backend is needed.
const SHOT_DIR = process.env.MSO_SCREENSHOT_DIR || "/tmp/opencode";
mkdirSync(SHOT_DIR, { recursive: true });

ensureBuild();
let preview;
let browser;
try {
  preview = await startVitePreview("http://127.0.0.1:9");
  browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(15_000);

  await page.goto(`${preview.origin}/reel-editor?demo=1`);
  const root = page.locator(".reel-root");
  await root.waitFor();

  // Seed project: 4 + 5 + 3 = 12s across three clips.
  const timecode = page.getByLabel("Current timecode");
  await timecode.waitFor();
  async function checkPreviewBounds() {
    const preview = await root.locator(".stage-frame").boundingBox();
    const well = await root.locator(".stage-well").boundingBox();
    const transport = await root.locator(".transport-bar").boundingBox();
    assert.ok(preview && well && transport);
    assert.ok(preview.y >= well.y - 1, "preview must not cover the project bar");
    assert.ok(preview.y + preview.height <= transport.y, "playback controls must stay below the preview");
    assert.ok(transport.y < page.viewportSize().height, "playback controls must be reachable in the initial view");
  }
  await checkPreviewBounds();
  assert.match(await timecode.innerText(), /00:00\.0 \/ 00:12\.0/);

  const ruler = root.locator(".ruler-body");
  await ruler.scrollIntoViewIfNeeded();
  const scale = await ruler.boundingBox();
  assert.ok(scale);
  await ruler.click({ position: { x: scale.width / 2, y: 6 } });
  assert.match(await timecode.innerText(), /00:06\.0 \/ 00:12\.0/, "midpoint uses the timeline, excluding the lane label");
  await ruler.click({ position: { x: 1, y: 6 } });
  assert.match(await timecode.innerText(), /00:00\.0 \/ 00:12\.0/);

  const firstClip = page.locator(".clip-block").first();
  const clipDurationBefore = await firstClip.locator(".clip-dur").innerText();
  assert.equal(clipDurationBefore, "4s");

  // Drag the start handle 25% of the clip width to the right and commit.
  const handle = page.getByRole("button", { name: "Trim start of Opening Hook" });
  await handle.scrollIntoViewIfNeeded();
  await delay(200);
  const handleBox = await handle.boundingBox();
  const clipBox = await firstClip.boundingBox();
  assert.ok(handleBox && clipBox, "trim handle and clip block must be laid out");
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + clipBox.width * 0.25, handleBox.y + handleBox.height / 2, { steps: 8 });
  await page.mouse.up();

  await page.locator(".clip-block.selected .clip-dur").waitFor();
  const clipDurationAfter = await firstClip.locator(".clip-dur").innerText();
  assert.notEqual(clipDurationAfter, "4s", `expected a trim after the drag, saw ${clipDurationAfter}`);
  assert.match(clipDurationAfter, /trimmed$/);
  assert.match(await timecode.innerText(), /\/ 00:1[01]\.\d/, "total duration must shrink with the trim");

  // Keyboard path: the same handle must trim without a pointer.
  const beforeKey = await firstClip.locator(".clip-dur").innerText();
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await delay(60);
  const afterKey = await firstClip.locator(".clip-dur").innerText();
  assert.notEqual(afterKey, beforeKey, `keyboard trim must change the clip duration (${beforeKey} -> ${afterKey})`);

  await page.setViewportSize({ width: 390, height: 844 });
  await delay(250);
  await root.locator(".stage-well").scrollIntoViewIfNeeded();
  await checkPreviewBounds();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, "no page overflow at 390px");
  assert.deepEqual(errors, []);

  await page.setViewportSize({ width: 1440, height: 900 });
  await delay(200);
  // Pointer-drag reorder: drag the first clip past the last one.
  const names = () => page.locator(".clip-name").allInnerTexts();
  const before = await names();
  assert.ok(before.length >= 3, `need 3 clips to test reorder, saw ${before.length}`);
  const firstSlot = page.locator(".clip-slot").first();
  const lastSlot = page.locator(".clip-slot").last();
  await firstSlot.scrollIntoViewIfNeeded();
  await delay(200);
  const firstBox = await firstSlot.boundingBox();
  const lastBox = await lastSlot.boundingBox();
  assert.ok(firstBox && lastBox, "clip slots must be laid out");
  await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(lastBox.x + lastBox.width * 0.9, lastBox.y + lastBox.height / 2, { steps: 12 });
  assert.equal(await page.locator(".drop-indicator").count(), 1, "a drop indicator must show while dragging");
  await page.mouse.up();
  await delay(120);
  const afterDrag = await names();
  const titleOf = (entry) => entry.replace(/^\d+\. /, "");
  assert.equal(titleOf(afterDrag[afterDrag.length - 1]), titleOf(before[0]), "dragged clip must land last");
  assert.equal(await page.locator(".drop-indicator").count(), 0, "drop indicator must clear after drop");

  // Keyboard/AT path stays intact: same reorder through the `<` button.
  await page.locator(".clip-slot").last().getByRole("button", { name: /^Move .* left$/ }).click();
  await delay(80);
  const afterButton = await names();
  assert.equal(titleOf(afterButton[afterButton.length - 2]), titleOf(before[0]), "`<` must still move the clip one index left");

  await page.screenshot({ path: `${SHOT_DIR}/reel-editor-trim.png` });

  // The project outlives a reload, and the timeline leaves as a playable video.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("textbox", { name: "Project title" }).fill("My Reel");
  await page.reload();
  assert.equal(await page.getByRole("textbox", { name: "Project title" }).inputValue(), "My Reel");
  assert.deepEqual(await names(), afterButton);
  const exportButton = page.getByRole("button", { name: "Export video" });
  await exportButton.click();
  await page.getByRole("button", { name: "Cancel export" }).click();
  await page.getByText("Export canceled.").waitFor();
  while (await page.locator(".clip-slot").count() > 1) {
    await page.locator(".clip-slot").last().getByRole("button", { name: /^(Delete|Remove)/ }).click();
  }
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  assert.equal(download.suggestedFilename(), "my-reel.webm");
  const bytes = readFileSync(await download.path());
  const played = await page.evaluate(async (base64) => {
    const video = document.createElement("video");
    video.muted = true;
    video.src = URL.createObjectURL(await new Response(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))).blob());
    await video.play();
    return { width: video.videoWidth, height: video.videoHeight };
  }, bytes.toString("base64"));
  assert.deepEqual(played, { width: 1080, height: 1920 });
  assert.deepEqual(errors, []);
  console.log(`PASS Reel Editor: drag trim ${clipDurationBefore} -> ${clipDurationAfter}, keyboard trim -> ${afterKey}, drag reorder and button reorder on ${before.length} clips, no overflow at 390px`);
} finally {
  await browser?.close();
  if (preview) {
    preview.proc.kill("SIGTERM");
    await once(preview.proc, "exit").catch(() => {});
  }
}
