// From frontend/svelte, after "bun run build" and cargo build -p mso-shell-host.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import { launchChromium } from "./_browser-launch.mjs";
import { roomFixture } from "./assistant-room-fixture.mjs";

const out = process.argv[2];
if (out) await mkdir(out, { recursive: true });
const browser = await launchChromium();
try {
  for (const [width, height, colorScheme] of [[1440, 900, "dark"], [390, 844, "light"], [390, 844, "dark"], [1440, 900, "light"]]) {
    const { state, base, records, close } = await roomFixture();
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme, reducedMotion: "reduce", hasTouch: width < 600 });
    await ctx.addCookies([{ name: "session", value: "fixture", url: base }]);
    await ctx.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(6000);
    const room = page.getByRole("region", { name: "Alfa Assistant", exact: true });
    const button = name => room.getByRole("button", { name, exact: true });
    const log = room.getByRole("log");
    const input = room.locator(".composer-input");
    const type = async text => { await input.fill(text); if (width < 600) await button("Send message").tap(); else await input.press("Enter"); };
    const choose = async name => {
      await input.fill("@" + name);
      await expect(room.getByRole("option", { name: new RegExp(name) })).toBeVisible();
      await input.press("Enter");
    };
    const nav = async label => {
      if (!await room.locator(".threads-pane").isVisible()) await button("Open chats").click();
      await room.getByRole("navigation", { name: "Alfa views" }).getByRole("button", { name: label }).click();
    };
    const capture = async name => {
      await page.evaluate(() => document.fonts.ready);
      assert(await room.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1));
      const audit = await new AxeBuilder({ page }).include(".assistant-shell")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(audit.violations.map(v => [v.id, v.nodes.map(n => n.target)]), [], name);
      if (out) await page.screenshot({ path: out + "/" + width + "-" + colorScheme + "-" + name + ".png", animations: "disabled" });
    };
    try {
      await page.goto(base + "/assistant");
      await expect(input).toBeVisible();
      await expect(button("Refresh workspace")).toBeEnabled();
      await capture("empty");
      await type("Review the two draft sections.");
      await expect(log.getByText(/I found two/)).toBeVisible();
      await type("Start with the release notes.");
      await expect(log.getByText(/keep the release notes/)).toBeVisible();
      assert.equal(state.assistant.length, 2);
      assert.equal(state.assistant[1].messages.length, 3);
      for (const name of ["Review", "Release"]) {
        await choose(name);
        await type(name === "Review" ? "Check the sources and links." : "Check the final notes.");
        await expect(page.getByRole("dialog")).toBeVisible();
        assert.equal(state.profiles.length, name === "Review" ? 0 : 1);
        await page.getByRole("button", { name: "Run agent", exact: true }).click();
        await expect(log.getByText(name === "Review" ? "Sources and links checked." : "Both sections are ready for review.")).toBeVisible();
      }
      const counts = room.getByRole("button", { name: /2 assignments.*5 reports/ });
      await expect(counts).toBeVisible();
      assert.equal(state.profiles.length, 2);
      await expect(button("completed · Inspect message from Release")).toBeVisible();
      await capture("chat");
      await counts.click();
      await expect(room.locator(".work-inspector")).toContainText("demo-agent-1");
      const meter = room.getByRole("progressbar", { name: "Assignments reported complete" });
      await expect(meter).toHaveAttribute("max", "2");
      await expect(meter).toHaveAttribute("value", "2");
      await expect(room.locator(".work-inspector")).toContainText("5 / 5");
      await expect(room.locator(".work-inspector dt").filter({ hasText: "Recipient" }).locator("+ dd")).toHaveText("Owner");
      await capture("inspector");
      if (width >= 1100) {
        const grip = room.getByRole("slider", { name: "Inspector width" });
        await grip.press("ArrowLeft");
        await expect(grip).toHaveAttribute("aria-valuenow", "350");
        await grip.press("ArrowRight");
      } else {
        const summary = room.getByRole("tab", { name: "Summary" });
        await summary.press("ArrowRight");
        await expect(room.getByRole("tab", { name: "Profiles" })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(button("Inspector, profiles and tools")).toBeFocused();
      }
      await nav("Agents");
      await expect(room.getByRole("table", { name: "Agent assignments" })).toContainText("Release");
      if (width >= 1100) await expect(meter).toBeVisible();
      await capture("table");
      await button("Kanban").click();
      await expect(button("Kanban")).toHaveAttribute("aria-pressed", "true");
      await capture("kanban");
      await nav("Activity history");
      await expect(room.getByRole("region", { name: "Activity history" })).toContainText("review_sources");
      await capture("history");
      await nav("Chat");
      await choose("Owner");
      await type("Owner-only note");
      await expect(log.getByText("Owner-only note")).toBeVisible();
      await input.fill("@");
      await expect(room.getByRole("option", { name: /unpaired/ })).toHaveAttribute("aria-disabled", "true");
      await capture("mentions");
      await choose("studio");
      await type("Check the release.");
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      assert.equal(state.sends.length, 0);
      await button("Send message").click();
      await page.getByRole("button", { name: "Send to peer", exact: true }).click();
      await expect(button("Refresh task")).toBeVisible();
      await button("Refresh task").click();
      await expect(log.getByText("Studio acknowledged the request.")).toBeVisible();
      assert.equal(state.reads, 1);
      assert.equal(state.sends.length, 1);
      assert.equal(state.sends[0].message, "Check the release.");
      await type("Continue in this conversation.");
      await expect.poll(() => state.assistant.length).toBe(3);
      const history = JSON.stringify(state.assistant[2].messages);
      assert(!/Owner-only|Studio|Check the release\.|sources and links|final notes/.test(history));
      await expect.poll(() => [...records.values()][0]?.messages?.length).toBe(13);
      assert(!JSON.stringify([...records.values()]).includes('"grant"'));
      await button("New chat").first().click();
      await expect(meter).toHaveCount(0);
      if (!await room.locator(".threads-pane").isVisible()) await button("Open chats").click();
      await button("Search chats").click();
      await room.getByRole("searchbox").fill("draft sections");
      await room.locator(".thread-select").first().click();
      await expect(log.getByText("Studio acknowledged the request.")).toBeVisible();
      assert.equal(state.sends.length, 1);
      assert.equal(state.profiles.length, 2);
      // A real HTTP rejection after submit must not steal focus or erase later work.
      const status = width < 600 ? 503 : 403;
      const edit = colorScheme === "dark";
      const prompt = `Synthetic rejection ${status} ${colorScheme}`;
      const endpoint = base + "/api/assistant";
      const originalCount = state.assistant.length;
      let calls = 0, release;
      const gate = new Promise(resolve => { release = resolve; });
      const reject = async route => {
        calls++;
        await gate;
        await route.fulfill({ status, json: { error: status === 403 ? "model_disabled" : "model_preferences_unavailable" } });
      };
      await page.route(endpoint, reject);
      try {
        await type(prompt);
        await expect.poll(() => calls).toBe(1);
        await expect(input).toBeEditable();
        await expect(input).toHaveValue("");
        if (edit) {
          await input.fill("A newer draft");
          await input.fill("");
        }
        await button("Refresh workspace").focus();
        await expect(button("Refresh workspace")).toBeFocused();
        release();
        await expect(button("Check again")).toBeVisible();
        await expect(input).toHaveValue(edit ? "" : prompt);
        await expect(button("Refresh workspace")).toBeFocused();
        await expect(log.getByText(prompt, { exact: true })).toHaveCount(0);
        await expect(button("Send message")).toBeDisabled();
        if (edit) {
          await button("Restore unsent draft").click();
          await expect(input).toHaveValue(prompt);
          await expect(button("Restore unsent draft")).toHaveCount(0);
        }
        assert.equal(calls, 1);
        assert.equal(state.assistant.length, originalCount);
        await capture("rejected-draft");
      } finally {
        release();
        await page.unroute(endpoint, reject);
      }
      state.role = "viewer";
      const denied = await page.request.get(base + "/api/v1/alfa/peers");
      assert.equal(denied.status(), 403);
      assert(!JSON.stringify(await denied.json()).includes("grant"));
      assert.equal(state.sends.length, 1);
      assert.deepEqual(errors, []);
      console.log("PASS Rust /assistant", width, colorScheme, "multi-turn, 2 assignments, 5 reports, task response, isolated history, 8 scoped axe checks");
    } catch (error) {
      if (out) await page.screenshot({ path: out + "/failure.png" });
      console.error("room errors", errors.slice(0, 3));
      throw error;
    } finally { await ctx.close(); close(); }
  }
} finally { await browser.close(); }
