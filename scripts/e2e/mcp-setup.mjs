import assert from "node:assert/strict";

// Model two independent deliveries: an MCP Apps result and ChatGPT's host globals.
// Only synthetic credentials are used. All requests stay in the test browser.
export async function checkSetupSessions(browser, resource) {
  const host = "https://chatgpt.example.test";
  const ui = "https://mso-ui.example.com";
  const endpoint = "https://mso.example.com/api/integrations/setup";
  const context = await browser.newContext({ viewport: { width: 390, height: 850 } });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const target = { user: "demo", connection: "demo-dns", provider: "cloudflare", method: "direct" };
  const expiresAt = Date.now() + 600_000;
  const message = (formId, letter) => ({
    structuredContent: {
      route: "/integrations", kind: "integrations", openPath: "/integrations", catalog: [],
      setup: { ...target, formId, expiresAt, title: "Cloudflare", store: "Fixture", remainingAttempts: 5,
        fields: [{ key: "apiToken", label: "API token", required: true, secret: true, description: "Test only" }],
        guidance: { url: "https://example.test", reference: "https://example.test", steps: [] } },
    },
    _meta: { integrationSetup: { formId, endpoint, token: letter.repeat(43) } },
  });
  const stale = message("closed", "a");
  const fresh = message("current", "b");
  const retry = message("retry", "c");
  const renewed = message("renewed", "d");
  const received = [];
  const errors = [];
  page.on("pageerror", err => errors.push(err.name));
  await page.route("**/*", async route => {
    const req = route.request();
    if (req.url() === ui + "/page") return route.fulfill({ contentType: "text/html",
      body: '<script>window.openai={toolResponseMetadata:' + JSON.stringify(stale._meta) + '}</script>' + resource.text });
    if (req.url() === host + "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html>
      <iframe title="MSO" style="width:100%;height:800px;border:0" src="${ui}/page"></iframe>
      <script>
      window.addEventListener("message",e=>{
        if(e.origin!=="${ui}"||e.source!==document.querySelector("iframe").contentWindow)return;
        const {method,params,id}=e.data;
        if(method==="ui/initialize")e.source.postMessage({id,jsonrpc:"2.0",result:{protocolVersion:"2026-01-26"}},"${ui}");
        if(method==="tools/call"){
          window.reopened=params;
          e.source.postMessage({id,jsonrpc:"2.0",result:${JSON.stringify({...renewed,structuredContent:{result:renewed.structuredContent}})}},"${ui}");
        }
      });
      </script>` });
    if (req.url() !== endpoint) return route.abort();
    const headers = { "access-control-allow-origin": ui, "access-control-allow-headers": "Authorization, Content-Type" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const auth = await req.headerValue("authorization");
    const id = [stale, fresh, retry, renewed].find(m => auth === "Bearer " + m._meta.integrationSetup.token)?.structuredContent.setup.formId;
    received.push(id);
    if (id === "retry") return route.fulfill({ status: 401, headers, json: { error: "setup_expired_or_invalid", message: "Closed setup." } });
    return route.fulfill({ headers, json: { ok: true, verified: true, provider: "cloudflare" } });
  });
  try {
    await page.goto(host);
    const frame = page.frameLocator("iframe");
    const send = payload => page.evaluate(data => document.querySelector("iframe").contentWindow.postMessage(
      { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: data }, "https://mso-ui.example.com"), payload);
    const input = frame.locator("#setup-apiToken");
    const save = frame.getByRole("button", { name: "Verify & save" });
    await send({ structuredContent: fresh.structuredContent });
    await frame.getByText("Secure form unavailable").waitFor();
    assert.equal(await input.count(), 0);
    assert.deepEqual(received, []);
    await send(fresh);
    await input.fill("synthetic-example");
    await send(fresh);
    await save.click();
    await frame.getByText("Verified and saved in MSO.").waitFor();
    assert.deepEqual(received, ["current"]);
    // Different forms can expire in exactly the same millisecond.
    await send(retry);
    await input.fill("synthetic-retry");
    await input.press("Enter");
    await frame.getByText("Closed setup.").waitFor();
    assert.equal(await input.inputValue(), "");
    await frame.getByRole("button", { name: "Reopen secure setup" }).click();
    await save.waitFor();
    assert.deepEqual(await page.evaluate(() => window.reopened), { name: "mso_integration", arguments: { ...target, action: "setup_open" } });
    assert.equal(await input.inputValue(), "");
    assert.deepEqual(received, ["current", "retry"]);
    await input.fill("synthetic-reopened");
    await save.click();
    await frame.getByText("Verified and saved in MSO.").waitFor();
    assert.deepEqual(received, ["current", "retry", "renewed"]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
