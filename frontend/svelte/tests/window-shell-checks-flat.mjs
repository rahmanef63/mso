// Window shell regressions, part 1: switcher removal, flat feature roots, minimize.
//
// Each check owns its own page, so one broken behaviour does not hide the next one.

import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { isTransparent, paddingLabel, zeroPadding } from "./window-shell-fixtures.mjs";

const EDGE_FEATURES = [
  { slug: "workflows", root: "[data-workflows-state]", label: "Workflows" },
  { slug: "memory", root: "[data-memory-graph-state]", label: "Memory Graph" },
];

export async function runFlatChecks({ check, openSeededPage }) {
  // 1. Floating device switcher removal.
  await check("1. no floating device switcher", async () => {
    const page = await openSeededPage();
    try {
      await delay(400);
      const count = await page.locator("[data-apple-device-switcher], .aos-switcher-pill").count();
      assert.equal(
        count,
        0,
        `floating device switcher must be gone at 1280x800, found ${count} node(s) matching `
          + "[data-apple-device-switcher] or .aos-switcher-pill (bug: floating device switcher)",
      );
    } finally {
      await page.close();
    }
  });

  // 2a. Devices root is flat and direct.
  await check("2a. Devices root is a direct, unpainted child of .win-body", async () => {
    const page = await openSeededPage();
    try {
      await page.locator('.desktop-icon-tile[data-app="devices"]').dblclick();
      const root = page.locator('[data-devices-state="ready"]');
      await root.waitFor({ state: "visible", timeout: 20_000 });

      const direct = await page.locator(".win-body > [data-devices-state='ready']").count();
      assert.equal(
        direct,
        1,
        `Devices root section must be a direct child of .win-body, found ${direct} direct match(es) `
          + "(bug: nested feature shell)",
      );

      const styles = await root.evaluate((el) => {
        const computed = getComputedStyle(el);
        return {
          background: computed.backgroundColor,
          borderTopWidth: computed.borderTopWidth,
          paddingTop: computed.paddingTop,
          paddingRight: computed.paddingRight,
          paddingBottom: computed.paddingBottom,
          paddingLeft: computed.paddingLeft,
        };
      });
      assert.ok(
        isTransparent(styles.background),
        `Devices root must paint no background, got ${styles.background} (bug: feature root box)`,
      );
      assert.equal(
        styles.borderTopWidth,
        "0px",
        `Devices root must have no top border, got ${styles.borderTopWidth} (bug: feature root box)`,
      );
      assert.ok(
        [styles.paddingTop, styles.paddingRight, styles.paddingBottom, styles.paddingLeft]
          .every((value) => parseFloat(value) >= 8 && parseFloat(value) <= 20),
        `Devices needs one content inset on all sides, got ${paddingLabel(styles)}`,
      );
    } finally {
      await page.close();
    }
  });

  // 2b. Files shell is edge-to-edge in the window body.
  await check("2b. Files shell is a direct child and .win-body is edge-to-edge", async () => {
    const page = await openSeededPage();
    try {
      await page.locator('.desktop-icon-tile[data-app="files"]').dblclick();
      const shell = page.locator(".files-shell");
      await shell.waitFor({ state: "visible", timeout: 20_000 });

      const direct = await page.locator(".win-body > .files-shell").count();
      assert.equal(
        direct,
        1,
        `Files shell must be a direct child of .win-body, found ${direct} direct match(es) `
          + "(bug: nested feature shell)",
      );

      const body = page.locator(".win-body").filter({ has: page.locator(".files-shell") }).first();
      const styles = await body.evaluate((el) => {
        const computed = getComputedStyle(el);
        return {
          paddingTop: computed.paddingTop,
          paddingRight: computed.paddingRight,
          paddingBottom: computed.paddingBottom,
          paddingLeft: computed.paddingLeft,
        };
      });
      assert.ok(
        zeroPadding(styles),
        `.win-body must add no padding around Files (edge-to-edge), got ${paddingLabel(styles)} `
          + "(bug: files window padding)",
      );

      const shellPadding = await shell.evaluate((el) => {
        const computed = getComputedStyle(el);
        return [computed.paddingTop, computed.paddingRight, computed.paddingBottom, computed.paddingLeft];
      });
      assert.deepEqual(
        shellPadding,
        ["0px", "0px", "0px", "0px"],
        `Files Finder shell must stay full-bleed inside .win-body, got ${JSON.stringify(shellPadding)} `
          + "(bug: files window padding)",
      );
      const mainPadding = await shell.locator(".files-main").first().evaluate((el) => {
        const computed = getComputedStyle(el);
        return parseFloat(computed.paddingLeft || "0");
      });
      assert.ok(
        mainPadding >= 12,
        `Files content canvas must keep its interior padding, got ${mainPadding}px (bug: files window padding)`,
      );
    } finally {
      await page.close();
    }
  });

  // 2c. The flat-root reset must not strip padding from edge-to-edge app roots.
  for (const feature of EDGE_FEATURES) {
    await check(`2c. ${feature.label} keeps its root padding in an edge-to-edge window`, async () => {
      const page = await openSeededPage({ path: `/${feature.slug}` });
      try {
        const root = page.locator(feature.root);
        await root.waitFor({ state: "visible", timeout: 20_000 });
        const body = page.locator(".win-body.edge-to-edge").filter({ has: root }).first();
        assert.equal(await body.count(), 1, `${feature.label} must mount inside an edge-to-edge .win-body`);
        assert.equal(
          await page.locator(`.win-body.edge-to-edge > ${feature.root}`).count(),
          1,
          `${feature.label} root must be a direct child of the edge-to-edge .win-body`,
        );

        const measured = await body.evaluate(async (el) => {
          // getBoundingClientRect includes the frame's opening transform.
          // At scale(0.985) a correct 16px inset would measure just 15.76px.
          const opening = el.closest(".win-frame").getAnimations()
            .filter(animation => animation.animationName === "winPopIn");
          await Promise.all(opening.map(animation => animation.finished));
          const root = el.querySelector("section");
          const first = root?.firstElementChild;
          const bodyRect = el.getBoundingClientRect();
          const firstRect = first?.getBoundingClientRect() ?? null;
          const styles = root ? getComputedStyle(root) : null;
          return {
            bodyPadding: [getComputedStyle(el).paddingTop, getComputedStyle(el).paddingLeft],
            rootPadding: styles ? [styles.paddingTop, styles.paddingLeft] : null,
            rootInsetLeft: firstRect ? firstRect.left - bodyRect.left : null,
          };
        });
        assert.deepEqual(
          measured.bodyPadding,
          ["0px", "0px"],
          `${feature.label} edge-to-edge body must add no padding, got ${JSON.stringify(measured.bodyPadding)}`,
        );
        assert.ok(
          measured.rootPadding && measured.rootPadding.every((value) => Number.parseFloat(value) >= 16),
          `${feature.label} root must keep its own section padding, got ${JSON.stringify(measured.rootPadding)} `
            + "(bug: edge-to-edge root padding stripped)",
        );
        assert.ok(
          measured.rootInsetLeft !== null && measured.rootInsetLeft >= 16,
          `${feature.label} content must stay clear of the window edge, first child inset was `
            + `${measured.rootInsetLeft}px (bug: edge-to-edge root padding stripped)`,
        );
      } finally {
        await page.close();
      }
    });
  }

  // 3. Minimize hides the frame and the chip restores it.
  await check("3. minimize hides the frame and the minimized chip restores it", async () => {
    const page = await openSeededPage();
    try {
      await page.locator('.desktop-icon-tile[data-app="devices"]').dblclick();
      await page.locator('[data-devices-state="ready"]').waitFor({ state: "visible", timeout: 20_000 });
      const frame = page.locator('.win-frame[data-win-app="devices"]');
      await frame.waitFor({ state: "visible", timeout: 15_000 });

      await frame.locator('button[aria-label^="Minimize "]').click();
      await delay(250);
      const failures = [];
      if (await frame.isVisible()) {
        failures.push("minimized window frame is still visible (bug: minimize does not hide the window)");
      }

      const chip = page.locator(".minimized-chip").first();
      const chipVisible = (await chip.count()) > 0 && (await chip.isVisible());
      if (!chipVisible) failures.push("no visible minimized chip in the dock/taskbar after minimize (bug: minimize chip)");
      else {
        await chip.click();
        await delay(250);
        if (!(await frame.isVisible())) {
          failures.push("clicking the minimized chip did not restore the window frame (bug: restore from minimize)");
        }
      }
      assert.equal(failures.length, 0, failures.join("; "));
    } finally {
      await page.close();
    }
  });
}
