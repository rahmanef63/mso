import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = resolve(ROOT, "../..");
const LAYOUT = join(ROOT, "src", "routes", "+layout.svelte");

test("+layout.svelte registers /sw.js from onMount behind browser and secure-context guards", () => {
  const src = readFileSync(LAYOUT, "utf8");
  assert.match(src, /import \{ onMount \} from "svelte"/);
  assert.match(src, /onMount\(\(\) => \{/);
  assert.match(src, /typeof window === "undefined"/);
  assert.match(src, /"serviceWorker" in navigator/);
  assert.match(src, /navigator\.serviceWorker\.register\("\/sw\.js"\)\.catch\(\(\) => \{\}\)/);
  // Loopback hosts are secure contexts too, and nothing may force an update takeover.
  assert.match(src, /"localhost", "127\.0\.0\.1", "\[::1\]"/);
  // Comments name these on purpose; only executable code matters here.
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//") && !line.trim().startsWith("*"))
    .join("\n");
  assert.doesNotMatch(code, /skipWaiting/);
  assert.doesNotMatch(code, /controllerchange/);
  assert.doesNotMatch(code, /\.update\(/);
});

test("+layout.svelte contains no em dash (antislop R-02)", () => {
  assert.ok(!readFileSync(LAYOUT, "utf8").includes("\u2014"));
});

test("manifest icons point at files that exist in public/", () => {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "static", "manifest.webmanifest"), "utf8"),
  ) as { icons?: Array<Record<string, string>> };
  const icons = manifest.icons ?? [];
  assert.ok(icons.length > 0, "expected a non-empty icons array");
  for (const icon of icons) {
    assert.ok(icon.src?.startsWith("/"), `icon src must be root absolute: ${icon.src}`);
    assert.ok(icon.sizes, `icon ${icon.src} is missing sizes`);
    assert.ok(icon.type, `icon ${icon.src} is missing type`);
    assert.ok(
      existsSync(join(REPO_ROOT, "public", icon.src.slice(1))),
      `icon ${icon.src} does not exist under public/`,
    );
  }
  assert.ok(
    icons.some((icon) => icon.purpose?.includes("maskable")),
    "expected at least one maskable icon",
  );
});

test("app.html declares the favicon and apple-touch-icon", () => {
  const html = readFileSync(join(ROOT, "src", "app.html"), "utf8");
  assert.match(html, /<link\s+rel="icon"\s+href="\/icon\.svg"\s+type="image\/svg\+xml"\s*\/>/);
  assert.match(html, /<link\s+rel="apple-touch-icon"\s+href="\/apple-touch-icon\.png"\s*\/>/);
});
