import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LAZY_CHROME_KEYS,
  createChromeLoaderCache,
  type LazyChromeKey,
} from "../src/lib/shell/lazy-chrome-meta.ts";

test("LAZY_CHROME_KEYS exposes all five shell chromes and five overlays with no duplicates", () => {
  assert.deepEqual(LAZY_CHROME_KEYS, [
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
    "appleDeviceSwitcher",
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

test("WorkspaceRoot.svelte dynamically imports all five shell chromes and overlays", () => {
  const src = readFileSync(
    new URL("../src/lib/shell/WorkspaceRoot.svelte", import.meta.url),
    "utf8",
  );
  assert.equal(src.includes("\u2014"), false, "em dash found in WorkspaceRoot.svelte");

  const lazyFiles = [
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
    "AppleDeviceSwitcher.svelte",
  ];
  for (const file of lazyFiles) {
    assert.doesNotMatch(
      src,
      new RegExp(`^import\\s+(?!type\\b).*${file.replace(".", "\\.")}["'];`, "m"),
      `${file} must not be statically imported in WorkspaceRoot.svelte`,
    );
    assert.equal(
      src.includes(`import("./${file}")`),
      true,
      `expected dynamic import for ${file} in WorkspaceRoot.svelte`,
    );
  }
});
