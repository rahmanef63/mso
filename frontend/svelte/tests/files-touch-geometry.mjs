import assert from "node:assert/strict";

export async function touchTarget(control) {
  const box = await control.boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44, String(control));
  return box;
}

export async function waitForWorkspaceSize(page, viewport) {
  // setViewportSize can resolve before the iOS workspace handles resize.
  // Read all button positions only once the Files frame fits the new viewport.
  await page.waitForFunction(({ width, height }) => {
    const measured = document.documentElement.style.getPropertyValue("--mso-visual-vh");
    return innerWidth === width && innerHeight === height && measured === height + "px";
  }, viewport, { timeout: 5000 });
}
