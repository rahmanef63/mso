import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LAZY_CHROME_KEYS,
  createChromeLoaderCache,
  desktopChromeKeys,
  type LazyChromeKey,
} from "../src/lib/shell/lazy-chrome-meta.ts";

test("LAZY_CHROME_KEYS exposes seven shell components and four overlays with no duplicates", () => {
  assert.deepEqual(LAZY_CHROME_KEYS, [
    "desktopIcons",
    "macosMenuBar",
    "macosDock",
    "windowsTaskbar",
    "iosShell",
    "androidShell",
    "dashboardShell",
    "launchpad",
    "missionControl",
    "windowsStartMenu",
    "windowsRunDialog",
  ]);
  assert.equal(new Set(LAZY_CHROME_KEYS).size, 11);
});

test("createChromeLoaderCache deduplicates concurrent and cached loads per key", async () => {
  const cache = createChromeLoaderCache<{ id: string }>();
  let calls = 0;
  let release!: (value: { id: string }) => void;

  const loader = () => {
    calls += 1;
    return new Promise<{ id: string }>((resolve) => {
      release = resolve;
    });
  };

  const first = cache.load("iosShell", loader);
  const second = cache.load("iosShell", loader);
  assert.equal(calls, 1);
  assert.equal(first, second);
  assert.equal(cache.has("iosShell"), true);
  assert.equal(cache.getResolved("iosShell"), undefined);

  const mod = { id: "IosHomeScreen" };
  release(mod);
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, mod);
  assert.equal(b, mod);
  assert.equal(cache.getResolved("iosShell"), mod);

  const third = cache.load("iosShell", () => {
    calls += 1;
    return Promise.resolve({ id: "ShouldNotRun" });
  });
  assert.equal(calls, 1);
  assert.equal(await third, mod);
});

test("createChromeLoaderCache isolates keys and clears failed loads for retry", async () => {
  const cache = createChromeLoaderCache<string>();
  const resolved = await Promise.all(
    LAZY_CHROME_KEYS.map((key: LazyChromeKey) => cache.load(key, async () => `chrome:${key}`)),
  );
  assert.equal(resolved.length, LAZY_CHROME_KEYS.length);

  cache.clear("dashboardShell");
  assert.equal(cache.has("dashboardShell"), false);
  assert.equal(cache.getResolved("dashboardShell"), undefined);
  assert.equal(cache.getResolved("macosDock"), "chrome:macosDock");

  let attempts = 0;
  await assert.rejects(
    () =>
      cache.load("dashboardShell", async () => {
        attempts += 1;
        throw new Error("network error");
      }),
    /network error/,
  );
  assert.equal(cache.has("dashboardShell"), false);

  await assert.rejects(
    () =>
      cache.load("dashboardShell", () => {
        attempts += 1;
        throw new Error("sync throw");
      }),
    /sync throw/,
  );
  assert.equal(cache.has("dashboardShell"), false);

  const recovered = await cache.load("dashboardShell", async () => {
    attempts += 1;
    return "DashboardShell";
  });
  assert.equal(attempts, 3);
  assert.equal(recovered, "DashboardShell");
});

test("Android shell stays one screen tall and parks desktop controls in the shade", () => {
  const src = readFileSync(
    new URL("../src/lib/shell/AndroidShell.svelte", import.meta.url),
    "utf8",
  );
  assert.match(src, /class:is-app-open=\{showingWindows\}/);
  assert.match(src, /height:\s*100dvh/);
  assert.match(src, /\.android-shell\.is-app-open \.android-window-list/);
  const shade = readFileSync(
    new URL("../src/lib/shell/AndroidQuickShade.svelte", import.meta.url),
    "utf8",
  );
  assert.match(src, /<AndroidQuickShade\b/);
  assert.match(shade, /class="android-shade-account"/);
  assert.equal(src.includes("\u2014") || shade.includes("\u2014"), false);
  const headerStart = src.indexOf('class="workspace-header android-status-bar"');
  const headerEnd = src.indexOf("</header>", headerStart);
  const header = src.slice(headerStart, headerEnd);
  assert.equal(header.includes("Commands"), false);
  assert.equal(header.includes("Sign out"), false);
  assert.equal(header.includes("Shell chrome"), false);
});

test("WorkspaceRoot.svelte dynamically imports all five shell chromes and overlays", () => {
  const src = readFileSync(
    new URL("../src/lib/shell/WorkspaceRoot.svelte", import.meta.url),
    "utf8",
  );
  assert.equal(src.includes("\u2014"), false, "em dash found in WorkspaceRoot.svelte");

  const lazyFiles = [
    "DesktopIcons.svelte",
    "MacosMenuBar.svelte",
    "MacosDock.svelte",
    "WindowsTaskbar.svelte",
    "IosHomeScreen.svelte",
    "AndroidShell.svelte",
    "DashboardShell.svelte",
    "LaunchpadModal.svelte",
    "MissionControl.svelte",
    "WindowsStartMenu.svelte",
    "WindowsRunDialog.svelte",
  ];
  for (const file of lazyFiles) {
    assert.doesNotMatch(
      src,
      new RegExp(`^\\s*import\\s+(?!type\\b).*${file.replace(".", "\\.")}["'];`, "m"),
      `${file} must not be statically imported in WorkspaceRoot.svelte`,
    );
    assert.equal(
      src.includes(`import("./${file}")`),
      true,
      `expected dynamic import for ${file} in WorkspaceRoot.svelte`,
    );
  }
});

test("desktop progress tracks only active chrome and authenticated desktop icons", () => {
  assert.deepEqual(desktopChromeKeys("macos", false), ["macosMenuBar"]);
  assert.deepEqual(desktopChromeKeys("macos", true), ["macosMenuBar", "macosDock", "desktopIcons"]);
  assert.deepEqual(desktopChromeKeys("windows", false), ["windowsTaskbar"]);
  assert.deepEqual(desktopChromeKeys("windows", true), ["windowsTaskbar", "desktopIcons"]);
  for (const authenticated of [false, true]) {
    for (const shell of ["ios", "android", "dashboard"] as const) {
      assert.deepEqual(desktopChromeKeys(shell, authenticated), []);
    }
  }
});
