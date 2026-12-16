// Verify the live Store, Extensions and Settings against the isolated release fixture.
import { AxeBuilder } from "@axe-core/playwright";
import { readFile, writeFile, mkdir, chmod } from "node:fs/promises";
import path from "node:path";
import { releaseExpect as expect } from "./release-fixture.mjs";

const MCP_TAB = "MCP Extensions";
const MARKET_TAB = "Skill Market";
const NO_MCP = "No MCP is installed on this target.";

async function capture(page, name) {
  if (!process.env.MSO_SCREENSHOT_DIR) return;
  await mkdir(process.env.MSO_SCREENSHOT_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(process.env.MSO_SCREENSHOT_DIR, name + ".png");
  await page.screenshot({ path: file, animations: "disabled" });
  await chmod(file, 0o600);
}

async function accessiblePanel(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const result = await new AxeBuilder({ page }).include('[role="tabpanel"]').withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(result.violations.map(item => ({ id: item.id, targets: item.nodes.map(node => node.target) }))).toEqual([]);
}

async function select(page, label) {
  await page.getByRole("tablist", { name: "Extension categories" }).getByRole("tab", { name: label, exact: true }).click();
  return page.getByRole("tabpanel", { name: label, exact: true });
}

function mcpRow(panel, name) {
  return panel.getByRole("list", { name: "Installed MCP servers" }).getByRole("listitem").filter({ hasText: name });
}

function marketRow(panel, name) {
  return panel.getByRole("list", { name: "Reviewed skill market" }).getByRole("listitem").filter({ hasText: name });
}

async function mutateSkill(page, base, action, id) {
  const catalog = await page.request.get(base + "/api/v1/skill-market");
  expect(catalog.ok()).toBe(true);
  const { skills } = await catalog.json();
  const row = skills.find(skill => skill.id === id);
  expect(row[action === "install" ? "canInstall" : "canRemove"]).toBe(true);
  const changed = await page.request.post(base + "/api/v1/skill-market", {
    headers: { Origin: base }, data: { id, action, revision: row.revision },
  });
  expect(changed.ok()).toBe(true);
  const latest = (await changed.json()).skills.find(skill => skill.id === id);
  expect(latest.state).toBe(action === "install" ? "installed" : "not-installed");
}

export async function storeExtensionsJourney(page, fixture) {
  const errors = [];
  const onError = error => errors.push(error.message);
  page.on("pageerror", onError);
  try {
    await page.goto(fixture.base + "/store");
    const store = page.locator("[data-app-store-state]");
    const tabs = store.getByRole("tablist", { name: "App Store sections" });
    for (const name of ["Discover", /^Installed/, /^Updates/]) await expect(tabs.getByRole("tab", { name })).toBeVisible();
    const search = store.getByRole("searchbox", { name: "Search apps" });
    await search.fill("T3 Code");
    const details = store.getByRole("button", { name: "T3 Code details", exact: true });
    await expect(details).toBeVisible();
    await details.click();
    await expect(page.getByRole("dialog", { name: "T3 Code" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(details).toBeFocused();
    await search.fill("");
    await accessiblePanel(page);
    await store.getByRole("button", { name: "Browse extensions", exact: true }).click();
    await expect(page).toHaveURL(/\/extensions$/);

    let panel = await select(page, MCP_TAB);
    await expect(panel.getByText(NO_MCP, { exact: true })).toBeVisible();
    const reviewed = panel.getByRole("list", { name: "Reviewed MCP plugins" }).getByRole("listitem").filter({ hasText: "SI-Coder" });
    await reviewed.getByRole("button", { name: "Use this plugin", exact: true }).click();
    await panel.getByRole("button", { name: "Install plugin", exact: true }).click();
    const installed = mcpRow(panel, "si-coder");
    await expect(installed.getByRole("button", { name: "Remove", exact: true })).toBeEnabled();
    const manifest = path.join(fixture.dir, ".mso-host-mcp/.mcp.json");
    expect(JSON.parse(await readFile(manifest, "utf8")).mcpServers["si-coder"].plugin).toBe("si-coder");
    await installed.getByRole("button", { name: "Remove", exact: true }).click();
    await installed.getByRole("button", { name: "Confirm remove", exact: true }).click();
    await expect(panel.getByText(NO_MCP, { exact: true })).toBeVisible();
    expect(JSON.parse(await readFile(manifest, "utf8")).mcpServers["si-coder"]).toBeUndefined();

    const script = path.join(fixture.dir, ".mso-host-mcp/fixture.mjs");
    await writeFile(script, `
      import readline from 'node:readline';
      readline.createInterface({input:process.stdin}).on('line',line=>{
        const message=JSON.parse(line);
        if(!message.id) return;
        const result=message.method==='initialize'
          ? {protocolVersion:message.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}}
          : {tools:[{name:'fixture_read',inputSchema:{type:'object',properties:{}}}]};
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\\n');
      });
    `, { mode: 0o600 });
    await writeFile(manifest, JSON.stringify({ mcpServers: { fixture: { command: process.execPath, args: [script] } } }));
    await panel.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(mcpRow(panel, "fixture")).toBeVisible();
    const discovery = await page.request.post(fixture.base + "/api/v1/project-mcp", {
      headers: { Origin: fixture.base }, data: { action: "tools", project: "@host", server: "fixture" },
    });
    expect(discovery.ok()).toBe(true);
    const tools = await discovery.json();
    expect(tools.complete).toBe(true);
    expect(tools.tools).toEqual([expect.objectContaining({ name: "fixture_read" })]);
    await capture(page, "store-mcp-desktop");

    panel = await select(page, MARKET_TAB);
    let ponytail = marketRow(panel, "Ponytail");
    await expect(ponytail.getByText("not-installed", { exact: true })).toBeVisible();
    await ponytail.getByRole("button", { name: "Inspect", exact: true }).click();
    const skill = page.getByRole("dialog", { name: "Ponytail", exact: true });
    await expect(skill.getByText("mso skills install ponytail", { exact: true })).toBeVisible();
    await skill.getByRole("button", { name: "Close", exact: true }).click();
    await mutateSkill(page, fixture.base, "install", "ponytail");
    await panel.getByRole("button", { name: "Refresh skill market", exact: true }).click();
    await expect(ponytail.getByText("installed", { exact: true })).toBeVisible();
    const file = path.join(fixture.dir, "skills/ponytail/SKILL.md");
    expect(await readFile(file, "utf8")).toContain("name: ponytail");
    await capture(page, "store-skills-desktop");
    await page.reload();
    panel = await select(page, MARKET_TAB);
    ponytail = marketRow(panel, "Ponytail");
    await expect(ponytail.getByText("installed", { exact: true })).toBeVisible();
    await select(page, "Installed Skills & Recipes");
    await expect(page.getByRole("list", { name: "Agent skills" }).getByText("ponytail", { exact: true }).first()).toBeVisible();
    panel = await select(page, MARKET_TAB);
    await mutateSkill(page, fixture.base, "remove", "ponytail");
    await panel.getByRole("button", { name: "Refresh skill market", exact: true }).click();
    await expect(marketRow(panel, "Ponytail").getByText("not-installed", { exact: true })).toBeVisible();
    await expect(readFile(file, "utf8")).rejects.toMatchObject({ code: "ENOENT" });

    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1363, height: 936 }]) {
      await page.setViewportSize(viewport);
      await page.goto(fixture.base + "/extensions");
      panel = await select(page, MCP_TAB);
      await expect(panel.getByRole("heading", { name: "MCP extensions", exact: true })).toBeVisible();
      await expect(mcpRow(panel, "fixture").getByRole("button", { name: "Remove", exact: true })).toBeEnabled();
      await accessiblePanel(page);
      if (viewport.width === 390) await capture(page, "store-mcp-mobile");
      panel = await select(page, MARKET_TAB);
      await expect(panel.getByRole("heading", { name: MARKET_TAB, exact: true })).toBeVisible();
      await expect(marketRow(panel, "Ponytail").getByRole("button", { name: "Inspect", exact: true })).toBeEnabled();
      await accessiblePanel(page);
      if (viewport.width === 390) await capture(page, "store-skills-mobile");
    }

    await page.goto(fixture.base + "/settings");
    const sections = page.getByRole("button", { name: "Settings sections", exact: true });
    if (await sections.isVisible()) await sections.click();
    await page.getByRole("button", { name: "MCP Servers", exact: false }).first().click();
    const scope = page.locator("[data-project-mcp-state]");
    await expect(scope.getByRole("heading", { name: "Project MCP Servers", exact: true })).toBeVisible();
    await scope.getByLabel("Project", { exact: true }).fill("@host");
    await scope.getByRole("button", { name: "Inspect", exact: true }).click();
    await expect(scope.getByRole("list", { name: "Project MCP servers" }).getByText("fixture", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
    console.log("PASS App Store, Extensions, and Settings: catalog, file install/remove, reload persistence, tool discovery, reflow and accessibility");
  } finally { page.off("pageerror", onError); }
}
