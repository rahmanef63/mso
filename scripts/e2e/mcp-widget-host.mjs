import assert from "node:assert/strict";
import { chmod, mkdir } from "node:fs/promises";
import path from "node:path";
import { expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// Synthetic MCP host with a cross-origin iframe, no provider access and no clipboard.
const host = "https://host.example.org/check";
const widget = "https://mso-ui.example.com/check";
const actions = [
  { id: "check", label: "Check again", style: "primary", prompt: "Check read access again." },
  { id: "details", label: "Details", style: "primary", prompt: "Explain the status." },
  { id: "review", label: "Review", style: "danger", prompt: "Review the destination." },
];
const list = {
  title: "Connections", description: "Choose a connection to inspect its access.", searchable: true,
  items: ["GitHub", "Cloudflare"].map(title => ({
    id: title, title, subtitle: "Demo workspace", badge: "Connected", status: "success",
    icon: "integration", actions: [actions[1]],
  })),
  actions,
};
const block = {
  title: "GitHub access", status: "success", kind: "validation",
  description: "Repository metadata is readable. Write access has not been tested.",
  checks: [{ label: "Repository", state: "pass", detail: "Matches selection" }],
  fields: [{ id: "note", label: "Review note", input: "text" }], actions,
};
const setup = {
  structuredContent: {
    route: "/integrations", openPath: "/integrations", title: "Integrations", kind: "integrations", catalog: [],
    setup: {
      formId: "demo-setup", provider: "github", user: "studio", connection: "demo", title: "GitHub", method: "direct",
      fields: [{ key: "apiKey", label: "API key", stored: true, secret: true, required: true, description: "Enter a replacement." }],
      expiresAt: Date.now() + 600000, guidance: { steps: [], url: "https://example.com", reference: "https://example.com" },
    },
  },
  _meta: { integrationSetup: { formId: "demo-setup", token: "a".repeat(43), endpoint: "https://mso.example.com/api/integrations/setup" } },
};
const hostHtml = `<!doctype html><style>*{margin:0;border:0}iframe{display:block;width:100%;height:100vh}</style>
<iframe sandbox="allow-scripts allow-same-origin" src="${widget}"></iframe>
<script>
window.calls=[];
window.send=message=>window.frames[0].postMessage({jsonrpc:"2.0",...message},"https://mso-ui.example.com");
window.onmessage=event=>{
  const m=event.data;
  window.calls.push(m);
  if(m.method==="ui/initialize")window.send({id:m.id,result:{protocolVersion:"2026-01-26",hostContext:{theme:"dark",displayMode:"inline",containerDimensions:{maxHeight:815}}}});
  if(m.method==="ui/notifications/initialized")window.ready=true;
  if(m.method==="ui/open-link")window.send({id:m.id,result:{}});
};
</script>`;

async function inspect(browser, width, kind, resource) {
  const context = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: "light", reducedMotion: "reduce", serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    const unexpected = [];
    page.on("pageerror", error => unexpected.push(error.name));
    await context.route("**/*", route => {
      const url = route.request().url();
      if (url === widget) return route.fulfill({ contentType: "text/html", body: resource.text });
      if (url === host) return route.fulfill({ contentType: "text/html", headers: { "Permissions-Policy": "clipboard-write=(), clipboard-read=()" }, body: hostHtml });
      unexpected.push(route.request().resourceType());
      return route.abort();
    });
    await page.goto(host);
    await page.waitForFunction(() => window.ready);
    const frame = page.frames().find(f => f.url() === widget);
    await page.clock.install();
    const notify = (method, params) => page.evaluate(event => window.send(event), { method: "ui/notifications/" + method, params });
    const hostTheme = theme => notify("host-context-changed", { theme });
    const html = frame.locator("html");
    const screen = async mode => {
      if (!process.env.MSO_SCREENSHOT_DIR) return;
      await mkdir(process.env.MSO_SCREENSHOT_DIR, { recursive: true });
      const file = path.join(process.env.MSO_SCREENSHOT_DIR, "mso-" + kind + "-" + width + "-" + mode + ".png");
      await frame.locator(kind === "page" ? ".surface" : "main").screenshot({ path: file });
      await chmod(file, 0o600);
    };
    await expect(html).toHaveAttribute("data-theme", "dark");
    if (kind !== "page") {
      await notify("tool-input-partial", { arguments: { title: "Partial" } });
      await expect(frame.locator("#feedback")).toHaveText("Waiting for the result…");
      await notify("tool-result", { isError: true });
      await expect(frame.locator("#feedback")).toContainText("unavailable");
      await notify("tool-input", { arguments: {} });
    }
    const data = kind === "page" ? setup.structuredContent : kind === "list" ? list : block;
    const grouped = action => ({ result: { ok: true, action, data } });
    if (width === 1440 && kind !== "page") {
      await notify("tool-result", { structuredContent: grouped("render_page") });
      await expect(frame.locator("#feedback")).toContainText("invalid widget data");
    }
    const structuredContent = width === 1440 ? grouped("render_" + kind) : data;
    await notify("tool-result", { ...(kind === "page" ? setup : {}), structuredContent });
    if (kind === "page") {
      const input = frame.locator("#setup-apiKey");
      const copy = frame.getByRole("button", { name: "Copy API key", exact: true });
      await expect(copy).toBeDisabled();
      await input.fill("local-ui-fixture-9");
      await frame.getByRole("button", { name: "Show API key" }).press("Enter");
      await expect(input).toHaveAttribute("type", "text");
      await copy.click();
      await expect(input).toHaveAttribute("type", "password");
      await expect(frame.getByText(/This host restricts the clipboard/)).toBeVisible();
      await screen("restricted");
      await frame.getByRole("button", { name: "Open Integrations in MSO" }).click();
      await page.waitForFunction(() => window.calls.some(m => m.method === "ui/open-link"));
      const calls = await page.evaluate(() => window.calls);
      assert.deepEqual(calls.find(c => c.method === "ui/open-link").params, { url: "https://mso.example.com/integrations" });
      assert(!JSON.stringify(calls).includes("local-ui-fixture-9"));
      await notify("tool-cancelled", {});
      await expect(input).toHaveCount(0);
      await expect(frame.getByText(/Cancelled/)).toBeVisible();
    } else {
      const search = kind === "list";
      const field = frame.getByRole(search ? "searchbox" : "textbox");
      await expect(field).toBeVisible();
      await page.waitForFunction(() => window.calls.some(m => m.method === "ui/notifications/size-changed" && m.params.height > 0));
      if (width === 390) {
        const scan = await new AxeBuilder({ page }).include(["iframe", "main"]).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
        assert.deepEqual(scan.violations.map(v => v.id), []);
      }
      await screen("dark");
      const value = search ? "git" : "Review read access";
      await field.fill(value);
      await hostTheme("light");
      await expect(html).toHaveAttribute("data-theme", "light");
      await screen("light");
      await hostTheme("dark");
      await notify("host-context-changed", { locale: "id-ID" });
      await frame.evaluate(result => {
        window.openai = { theme: "light", toolOutput: result };
        window.dispatchEvent(new Event("openai:set_globals"));
      }, search ? list : block);
      await expect(html).toHaveAttribute("data-theme", "dark");
      await expect(field).toHaveValue(value);
      if (search) await expect(frame.locator(".item")).toHaveCount(1);
      await hostTheme(null);
      await expect(html).toHaveAttribute("data-theme", "light");
      const footer = frame.locator("footer");
      await expect(footer.locator("button:visible")).toHaveCount(2);
      await expect(footer.locator("button.primary")).toHaveCount(1);
      await footer.locator("summary").press("Enter");
      await expect(footer.getByText("Review", { exact: true })).toBeVisible();
      if (!search) {
        await footer.getByText("Review", { exact: true }).click();
        await expect(frame.locator("#feedback")).toContainText("confirm");
        await field.press("Escape");
        await expect(frame.locator("#feedback")).toHaveText("Cancelled.");
      }
      await footer.locator("summary").press("Enter");
      const send = search ? frame.locator(".item button").first() : footer.locator("button.primary");
      await send.press("Enter");
      await expect(send).toBeDisabled();
      await expect(frame.locator("#feedback")).toHaveText("Sending to chat…");
      await page.waitForFunction(() => window.calls.some(m => m.method === "ui/message"));
      const messages = await page.evaluate(() => window.calls.filter(m => m.method === "ui/message"));
      assert.equal(messages.length, 1);
      assert(messages[0].params.content[0].text.includes(search ? "GitHub" : value));
      await page.evaluate(id => window.send({ id, result: { isError: true } }), messages[0].id);
      await expect(frame.locator("#feedback")).toContainText("declined");
      await expect(send).toBeEnabled();
      await send.click();
      await page.waitForFunction(() => window.calls.filter(m => m.method === "ui/message").length === 2);
      await page.clock.fastForward(10100);
      await expect(frame.locator("#feedback")).toContainText("Delivery unconfirmed");
      await expect(send).toBeDisabled();
      assert.equal(await page.evaluate(() => window.calls.filter(m => m.method === "ui/message").length), 2);
      await notify("tool-cancelled", {});
      await expect(field).toHaveValue("");
      await expect(send).toBeDisabled();
      await expect(frame.locator("#feedback")).toContainText("Cancelled");
      if (!search) {
        await notify("tool-input", { arguments: {} });
        await notify("tool-result", { structuredContent: { ...block, fields: [{ id: "apiKey", label: "API key" }] } });
        await expect(frame.getByText(/Open private setup/)).toBeVisible();
        await expect(field).toHaveCount(0);
        await expect(frame.locator("button")).toHaveCount(0);
      }
    }
    assert(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => window.send({ id: 200, method: "ui/resource-teardown", params: {} }));
    await page.waitForFunction(() => window.calls.some(m => m.id === 200 && m.result));
    assert.deepEqual(unexpected, []);
    console.log("PASS MCP host", kind, width);
  } finally {
    await context.close();
  }
}

export async function checkWidgets(browser, resources) {
  for (const width of [390, 1440]) {
    for (const [kind, resource] of Object.entries(resources)) await inspect(browser, width, kind, resource);
  }
}
