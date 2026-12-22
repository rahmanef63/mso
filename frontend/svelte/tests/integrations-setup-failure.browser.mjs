import assert from "node:assert/strict";
import { runSectionCases } from "./_settings-sections-harness.mjs";

await runSectionCases({
  "a connection whose setup fails to open is still reported as created": async (open) => {
    const page = await open("provider", {
      "POST /api/v1/integrations": () => ({ body: { ok: true } }),
      "POST /api/v1/infra/setup": () => ({ status: 503, body: { error: "setup_unavailable" } }),
    }, {
      provider: { id: "github", title: "GitHub", description: "Repositories", sources: [
        { id: "direct", label: "MSO direct", methods: [{ id: "direct", label: "Token", scope: "account", fields: [] }] },
      ] },
      connections: [], users: ["default"], owner: "default",
    });
    await page.locator("#detail-connection").fill("production");
    await page.getByRole("button", { name: "Create and configure" }).click();
    await page.getByRole("alert").waitFor();
    assert.match(await page.getByRole("alert").innerText(), /production was created, but its setup did not open/);
    assert.equal(await page.getByTestId("changed").innerText(), "Connection production created for GitHub.");
  },
});
