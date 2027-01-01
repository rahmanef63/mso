// Real-browser proof for the parts of Files and the editor that unit tests cannot reach:
// focus following the arrow keys, the unsaved edit guard, and the overwrite prompt.
import assert from "node:assert/strict";
import { startFixture } from "./window-shell-files-windows-fixtures.mjs";

const shots = process.env.MSO_SHOT_DIR;
const fixture = await startFixture();
try {
  for (const [name, width, scheme] of [["phone", 390, "dark"], ["desktop", 1280, "light"], ["phone", 390, "light"], ["desktop", 1280, "dark"]]) {
    const page = await fixture.browser.newPage({
      viewport: { width, height: 844 }, colorScheme: scheme, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const shot = (what) => shots ? page.screenshot({ path: `${shots}/${what}-${name}-${scheme}.png` }) : undefined;
    const errors = [];
    const reads = [];
    const disk = { "/w/a.txt": "alpha", "/w/b.txt": "beta", "/w/sub/child.txt": "child", "/w/sub/readme.md": "# Notes\r\n\r\nHello" };
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("mso:onboarding:v1", "done");
      localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios" }));
    });
    await page.route("**/api/v1/fs/usage**", route => route.fulfill({ json: { bytes: 1024, files: 23 } }));
    await page.route("**/api/v1/fs/list**", (route) => {
      const asked = new URL(route.request().url()).searchParams.get("path");
      const path = asked === "~" ? "/w" : asked;
      const names = path === "/w" ? ["a.txt", "b.txt", "line\nbreak.txt"] : ["child.txt", "readme.md"];
      return route.fulfill({ json: {
        path, parent: path === "/w" ? null : "/w", roots: [{ label: "Home", path: "/w" }],
        entries: [...names.map((n) => ({ name: n, kind: "file", size: 5 })), { name: "sub", kind: "dir", size: 0 }],
      } });
    });
    await page.route("**/api/v1/fs/read**", (route) => {
      const path = new URL(route.request().url()).searchParams.get("path");
      reads.push(path);
      return path in disk ? route.fulfill({ json: disk[path] }) : route.fulfill({ status: 404, json: {} });
    });
    await page.route("**/api/v1/fs/write", (route) => {
      const body = route.request().postDataJSON();
      disk[body.path] = body.content;
      return route.fulfill({ json: { ok: true } });
    });

    await page.goto(`${fixture.base}/files`);
    const files = page.locator('[data-files-state="ready"]').first();
    await files.waitFor({ timeout: 20000 });
    const row = (n) => files.locator(`[data-entry-open="${n}"]`);
    assert.equal(await files.locator("[data-entry-open]").count(), 4, "a name with a newline must still render");
    // Back and Forward move the folder, not only the address, and settle without extra history.
    const at = (path) => page.waitForURL((url) => url.pathname === `/files${path}`);
    await at("/w");
    const total = files.getByText(/23 files incl/).first();
    await total.waitFor({ state: "attached" });
    await (name === "desktop" ? row("sub").dblclick() : row("sub").click());
    await at("/w/sub");
    await files.locator('[aria-current="location"]').first().waitFor();
    assert.equal(await total.count(), 0, "parent usage must not follow navigation");
    await row("a.txt").waitFor({ state: "detached" });
    if (name === "phone") {
      await page.setViewportSize({ width: 320, height: 568 });
      await row("readme.md").click();
      const reader = files.getByLabel("Preview of readme.md");
      const button = (name) => reader.getByRole("button", { name, exact: true });
      const modes = reader.getByRole("group", { name: "Markdown view" });
      await modes.waitFor();
      const viewport = await reader.boundingBox();
      for (const element of [modes, reader.locator(".ql-meta-strip")]) {
        const box = await element.boundingBox();
        assert.ok(viewport.x + viewport.width - box.x - box.width >= 12, "keep the scrollbar off the reader card");
      }
      assert.equal(await button("Formatted").getAttribute("aria-pressed"), "true");
      assert.ok(await reader.locator("[data-markdown-preview]").isVisible());
      await button("Source").press("Enter");
      assert.equal(await button("Source").getAttribute("aria-pressed"), "true");
      assert.equal(await reader.locator(".preview-code").textContent(), disk["/w/sub/readme.md"]);
      await button("Formatted").press("Enter");
      for (const label of ["Edit", "More preview actions", "Close preview", "Formatted", "Source"]) {
        const box = await button(label).boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= 320);
        assert.ok(await button(label).evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), `${label} must not be covered by the shell`);
      }
      await button("Edit").press("Enter");
      const draft = reader.getByLabel("Edit readme.md");
      assert.equal(await draft.inputValue(), "# Notes\n\nHello");
      assert.equal(await reader.locator(".dirty-notice").count(), 0, "CRLF normalization is not a user edit");
      await draft.fill("a new heading");
      await reader.getByText("Unsaved changes").waitFor();
      await button("Close preview").press("Enter");
      await files.getByText("Save or cancel your unsaved edit first.").waitFor();
      assert.equal(await draft.inputValue(), "a new heading");
      await button("Cancel").press("Enter");
      assert.ok(await button("Edit").evaluate((el) => document.activeElement === el));
      await button("Close preview").press("Enter");
      assert.deepEqual(reads.splice(0), ["/w/sub/readme.md"]);
      assert.equal(disk["/w/sub/readme.md"], "# Notes\r\n\r\nHello");
      await page.setViewportSize({ width, height: 844 });
    }
    await page.goBack();
    await row("a.txt").waitFor();
    await at("/w");
    await page.goForward();
    await row("a.txt").waitFor({ state: "detached" });
    await page.goBack();
    await row("a.txt").waitFor();
    await page.waitForTimeout(200);
    await at("/w");

    if (name === "desktop") {
      await files.getByRole("button", { name: "Expand sub", exact: true }).click();
      const child = files.locator('[data-finder-parent="/w/sub"] .entry-row').filter({ hasText: "child.txt" });
      await child.dblclick();
      await files.locator('[aria-label="Preview of child.txt"]').waitFor();
      assert.deepEqual(reads.splice(0), ["/w/sub/child.txt"]);
      assert.equal(await child.getAttribute("aria-pressed"), "true");
      await files.getByRole("button", { name: "Close preview" }).click();
      await files.getByRole("button", { name: "Collapse sub", exact: true }).click();
      await child.waitFor({ state: "detached" });
    }

    await row("a.txt").focus();
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-entry-open") === "a.txt");
    if (name === "desktop") {
      await page.keyboard.press("ArrowDown");
      await page.waitForFunction(() => document.activeElement?.getAttribute("data-entry-open") === "b.txt");
      await page.keyboard.press("Enter");
    } else await row("b.txt").click();
    if (name === "phone") {
      assert.equal(await files.getByRole("searchbox").count(), 0, "folder search must not cover the document");
      assert.equal(await files.locator(".preview-meta strong").innerText(), "b.txt");
      const info = await files.locator(".ql-meta-strip").boundingBox();
      const text = await files.locator(".preview-code").first().boundingBox();
      assert.ok(info.y >= text.y + text.height, "metadata follows the document");
    }
    await files.getByRole("button", { name: "Edit", exact: true }).click();
    assert.deepEqual(reads, ["/w/b.txt"]);
    const area = files.locator("textarea").first();
    await area.fill("my unsaved words");
    await area.press("Escape");
    await files.getByText("Save or cancel your unsaved edit first.").waitFor();
    assert.equal(await area.inputValue(), "my unsaved words");
    await shot("files-edit");

    await page.goto(`${fixture.base}/editor`);
    const editor = page.locator("[data-editor-state]").first();
    await editor.waitFor({ timeout: 20000 });
    const path = editor.locator(".ide-toolbar input").first();
    await path.fill("/w/a.txt");
    await path.press("Enter");
    const code = editor.locator("textarea.code-input");
    await code.waitFor();
    await code.fill("mine");
    disk["/w/a.txt"] = "theirs";
    await code.press("Control+s");
    await editor.getByText(/changed on disk/).waitFor();
    assert.equal(disk["/w/a.txt"], "theirs");
    await shot("editor-conflict");
    await editor.getByRole("button", { name: "Overwrite file" }).click();
    await editor.getByText("File saved.").waitFor();
    assert.equal(disk["/w/a.txt"], "mine");

    // ESC [ ? 2004 h: the shell asks for bracketed paste, so a multi-line paste must not run by itself.
    const sent = [];
    await page.route("**/api/v1/term/**", (route) => {
      const url = route.request().url();
      if (url.includes("/open")) return route.fulfill({ json: { id: "t1" } });
      if (url.includes("/input")) sent.push(route.request().postDataJSON().data);
      return route.fulfill({ json: { ok: true } });
    });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { readText: async () => "echo one\necho two\n" } });
      // A stream that stays open: a fulfilled route would end it and drop the session to "connecting".
      const Real = window.EventSource;
      window.EventSource = function (url, init) {
        if (!String(url).includes("/term/stream")) return new Real(url, init);
        const target = new EventTarget();
        target.close = () => {};
        setTimeout(() => {
          target.onopen?.(new Event("open"));
          target.dispatchEvent(new MessageEvent("data", { data: btoa("\x1b[?2004hready$ ") }));
        }, 50);
        return target;
      };
    });
    await page.goto(`${fixture.base}/terminal`);
    await page.getByText("ready$").first().waitFor({ timeout: 20000 });
    if (name === "phone") {
      await page.getByText("Tap to show keyboard").click();
      await page.getByRole("button", { name: "Paste from clipboard" }).click();
      await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
      for (let i = 0; i < 20 && !sent.join("").includes("two"); i++) await page.waitForTimeout(50);
      assert.ok(sent.join("").includes("\x1b[200~echo one\recho two\r\x1b[201~"), JSON.stringify(sent));
    }
    await shot("terminal");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS files and editor safety at ${width}px, ${scheme}`);
  }
} finally {
  await fixture.stop();
}
