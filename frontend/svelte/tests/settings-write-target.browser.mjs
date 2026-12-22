import assert from "node:assert/strict";
import { runSectionCases } from "./_settings-sections-harness.mjs";

// Writes and results must belong to the target the owner is looking at.
await runSectionCases({
  "project MCP: a write goes to the inspected project, not to later text in the field": async (open) => {
    const writes = [];
    const page = await open("project-mcp", {
      "POST /api/v1/project-mcp": (request) => {
        const body = request.postDataJSON();
        if (body.action !== "inspect") writes.push(body);
        return { body: { project: body.project, installationScope: "project", revision: "empty-config", servers: [] } };
      },
    });
    await page.locator("#project-mcp-target").fill("alpha");
    await page.getByRole("button", { name: "Inspect" }).click();
    await page.locator("#project-mcp-alias").fill("sqlite");
    await page.locator("#project-mcp-url").fill("https://mcp.example.com/mcp");
    await page.locator("#project-mcp-target").fill("beta");
    await page.getByRole("button", { name: "Save server" }).click();
    await page.getByText("Saved sqlite.").waitFor();
    assert.deepEqual(writes.map((row) => row.project), ["alpha"]);
  },
  "project MCP: a rejected save keeps the form": async (open) => {
    const page = await open("project-mcp", {
      "POST /api/v1/project-mcp": (request) => request.postDataJSON().action === "inspect"
        ? { body: { project: "@host", installationScope: "host", revision: "r1", servers: [] } }
        : { status: 409, body: { error: "revision changed" } },
    });
    await page.getByRole("button", { name: "Inspect" }).click();
    await page.locator("#project-mcp-alias").fill("sqlite");
    await page.locator("#project-mcp-url").fill("https://mcp.example.com/mcp");
    await page.getByRole("button", { name: "Save server" }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.locator("#project-mcp-alias").inputValue(), "sqlite");
  },
  "Composio: a late session never appears under another connection": async (open) => {
    let release;
    const gate = new Promise((done) => { release = done; });
    const row = (id) => ({ id, user: "default", label: id, source: "direct", provider: "composio" });
    const page = await open("composio", {
      "GET /api/v1/integrations/composio/session": () => ({ body: { keyKind: "project" } }),
      "POST /api/v1/integrations/composio/session": async () => {
        await gate;
        return { body: { mcpUrl: "https://mcp.composio.dev/first-session" } };
      },
    }, { connections: [row("first"), row("second")] });
    await page.getByRole("button", { name: "Create session" }).click();
    await page.locator("#composio-connection").selectOption("second");
    release();
    await page.waitForTimeout(600);
    assert.equal(await page.getByText("first-session").count(), 0);
    assert.equal(await page.getByRole("button", { name: "Create session" }).isEnabled(), true);
  },
});
