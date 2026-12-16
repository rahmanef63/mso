import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function runOperationsChecks({ check, browser, base }) {
  await check("a discussion draft stays with its group and deletion can be canceled", async () => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const writes = [];
    const date = "2026-11-24T00:00:00Z";
    const groups = ["Support", "Release"].map((name) => ({
      id: name.toLowerCase(), name, members: [{ id: "m1", name: "Alfa", profile: "ops" }],
      maxRounds: 2, enabled: true, createdAt: date, updatedAt: date, runs: [],
    }));
    try {
      await page.route("**/api/v1/agent-groups", (route) => {
        if (route.request().method() === "POST") writes.push(route.request().postDataJSON());
        return route.fulfill({ json: { groups, revision: 1 } });
      });
      await page.goto(base + "/agent-group");
      const group = page.locator('[data-win-app="agent-group"]');
      const button = (name) => group.getByRole("button", { name, exact: typeof name === "string" });
      const topic = group.getByLabel("Discussion topic");
      await button(/Support/).click();
      await topic.fill("Support notes");
      await button("Back to groups").click();
      await expect(button(/Support/)).toBeFocused();
      await button(/Release/).click();
      await expect(topic).toHaveValue("");
      await button("Delete").click();
      await expect(button("Cancel")).toBeFocused();
      await button("Cancel").click();
      await expect(button("Delete")).toBeFocused();
      await button("Back to groups").click();
      await button(/Support/).click();
      await expect(topic).toHaveValue("Support notes");
      await button("Edit").press("Enter");
      await expect(group.getByRole("dialog").getByLabel("Group name")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(button("Edit")).toBeFocused();
      assert.deepEqual(writes, []);
    } finally {
      await page.close();
    }
  });

  await check("a desktop container stops once and only after confirmation", async () => {
    const page = await browser.newPage();
    const writes = [];
    const container = {
      id: "7bc9124de123", name: "fixture-desktop", state: "running", status: "running",
      labels: { bot: "example", user: null }, created: "", ports: "",
    };
    try {
      await page.route("**/api/v1/desktop/containers", (route) => route.fulfill({ json: { containers: [container] } }));
      await page.route("**/api/v1/desktop/screenshot?**", (route) => route.fulfill({
        contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90"/>',
      }));
      await page.route("**/api/v1/desktop/lifecycle", (route) => {
        const data = route.request().postDataJSON();
        writes.push(data);
        return route.fulfill({ json: { ...data, state: { ...container, state: "exited", status: "stopped" } } });
      });
      await page.goto(base + "/bot-desktops");
      const panel = page.locator('[data-win-app="bot-desktops"]');
      const button = (name) => panel.getByRole("button", { name, exact: true });
      // Container names can be reused. Both the preview and the confirmed
      // operation must refer to the same ID from the host inventory.
      const src = await panel.locator("img.bd-shot").getAttribute("src");
      assert.equal(new URL(src, base).searchParams.get("container"), container.id);
      await button("Stop").click();
      await button("Cancel").click();
      await button("Stop").click();
      assert.deepEqual(writes, []);
      await button("Confirm stop").click();
      await expect(button("Start")).toBeVisible();
      assert.deepEqual(writes, [{ action: "stop", container: container.id }]);
    } finally {
      await page.close();
    }
  });
}
