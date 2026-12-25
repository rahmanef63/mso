// Standalone offline check. Run from the repository root with Node 22.20+.
// All documents are fixtures. No browser permissions are granted.
import assert from "node:assert/strict";
import { BASELINE_SECURITY_HEADERS } from "../../../scripts/server-headers.mjs";
import { framePolicy } from "../src/lib/shell/frame-policy.ts";
import { launchChromium } from "./_browser-launch.mjs";

const browser = await launchChromium();
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  const shell = "https://shell.test/";
  const managed = "https://managed.test/";
  const policy = BASELINE_SECURITY_HEADERS["permissions-policy"];
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (![shell, shell + "copy", managed].includes(url)) return route.abort();
    return route.fulfill({
      contentType: "text/html",
      headers: url === shell ? { "Permissions-Policy": policy } : {},
      body: "<!doctype html><title>Local fixture</title><body></body>",
    });
  });

  const page = await context.newPage();
  await page.goto(shell);
  const examples = [
    { name: "same", src: shell + "copy", ...framePolicy("registered-app") },
    { name: "managed", src: managed, ...framePolicy("managed-dashboard") },
  ];
  await page.evaluate(async (items) => {
    for (const { name, src, sandbox, allow } of items) {
      const frame = document.createElement("iframe");
      frame.name = name;
      frame.src = src;
      frame.setAttribute("sandbox", sandbox);
      if (allow) frame.allow = allow;
      const ready = new Promise((resolve) => { frame.onload = resolve; });
      document.body.append(frame);
      await ready;
    }
  }, examples);

  const same = page.frame({ name: "same" });
  assert.equal(same.url(), shell + "copy");
  const copied = await same.evaluate(async () => {
    const writes = [];
    const mock = { writeText: async (value) => { writes.push(value); } };
    Object.defineProperty(navigator, "clipboard", { value: mock });
    if (navigator.clipboard !== mock) throw new Error("mock clipboard required");
    if (!document.featurePolicy.allowsFeature("clipboard-write")) throw new Error("copy denied");
    await mock.writeText("synthetic snippet");
    return writes;
  });
  assert.deepEqual(copied, ["synthetic snippet"]);

  const app = page.frame({ name: "managed" });
  assert.equal(app.url(), managed);
  assert.equal(await app.evaluate(() => document.featurePolicy.allowsFeature("clipboard-write")), false);
  const element = await app.frameElement();
  assert.equal(await element.getAttribute("allow"), null);
  assert.equal(await element.getAttribute("sandbox"),
    "allow-forms allow-modals allow-same-origin allow-scripts allow-downloads");
  assert.equal(await app.evaluate(() => window.open("about:blank") === null), true);
  console.log("PASS same-origin mock copy and managed dashboard isolation");
} finally {
  await browser.close();
}
