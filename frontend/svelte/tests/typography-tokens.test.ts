import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "../src");

const SEMANTIC_TYPE_TOKENS = [
  "--type-large-title",
  "--type-title-1",
  "--type-title-2",
  "--type-title-3",
  "--type-headline",
  "--type-body",
  "--type-callout",
  "--type-subhead",
  "--type-footnote",
  "--type-caption-1",
  "--type-caption-2",
  "--type-window-title",
  "--type-toolbar",
  "--lh-body",
  "--track-body",
];

const SHELL_PROFILES = ["macos", "windows", "ios", "android", "dashboard"];

test("styles.css owns canonical semantic typography, focus, and motion defaults", () => {
  const css = readFileSync(path.join(SRC, "styles.css"), "utf8");
  for (const token of [
    ...SEMANTIC_TYPE_TOKENS,
    "--type-micro",
    "--compact-body",
    "--weight-regular",
    "--weight-medium",
    "--weight-semibold",
    "--weight-bold",
    "--focus-width",
    "--focus-offset",
    "--focus-inset",
    "--dur-fast",
    "--dur-base",
    "--ease-standard",
  ]) {
    assert.match(css, new RegExp(`${token}\\s*:`), `styles.css must declare ${token}`);
  }
  const reducedIdx = css.indexOf(':root[data-reduced-motion="true"]');
  assert.ok(reducedIdx >= 0, "reduced motion block present");
  const reducedBlock = css.slice(reducedIdx, reducedIdx + 200);
  assert.match(reducedBlock, /--dur-fast:\s*0s/);
  assert.match(reducedBlock, /--dur-base:\s*0s/);
});

test("feature-surface.css defines the semantic typography contract for all five shells", () => {
  const css = readFileSync(path.join(SRC, "lib/shell/feature-surface.css"), "utf8");
  for (const chrome of SHELL_PROFILES) {
    const start = css.indexOf(`.win-frame[data-chrome="${chrome}"] {`);
    assert.ok(start >= 0, `missing .win-frame[data-chrome="${chrome}"] block`);
    const end = css.indexOf("}", start);
    const block = css.slice(start, end);
    for (const token of SEMANTIC_TYPE_TOKENS) {
      assert.match(block, new RegExp(`${token}\\s*:`), `${chrome} shell must declare ${token}`);
    }
  }
});

test("os-chrome.css defines shell font and motion tokens across desktop and mobile including dashboard", () => {
  const css = readFileSync(path.join(SRC, "lib/shell/os-chrome.css"), "utf8");
  const tokens = readFileSync(path.join(SRC, "styles.css"), "utf8");
  assert.match(tokens, /--font-sans:\s*"Plus Jakarta Sans Variable",\s*sans-serif;/);
  const workspace = css.match(/\.workspace\[data-chrome\]\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(workspace, /--shell-font:\s*var\(--font-sans\);/);
  assert.match(workspace, /font-family:\s*var\(--shell-font\);/);
  assert.equal(css.match(/--shell-font\s*:/g)?.length, 1, "all shells inherit the shared family");
  const dashBlocks = [...css.matchAll(/\.workspace\[data-chrome="dashboard"\]\s*\{([^}]*)\}/g)]
    .map((m) => m[1])
    .join("\n");
  assert.ok(dashBlocks.length > 0, "missing dashboard workspace blocks");
  assert.match(dashBlocks, /--shell-dur\s*:/);
  assert.match(dashBlocks, /--shell-ease\s*:/);
  assert.match(css, /:root\[data-reduced-motion="true"\]\s+\.workspace\[data-chrome\]\s*\{\s*--shell-dur:\s*0s;/);
});

test("WindowsSettings does not collide with shell .win-title and MediaMarkdown uses --font-mono", () => {
  const winCss = readFileSync(path.join(SRC, "lib/settings/WindowsSettings.css"), "utf8");
  assert.doesNotMatch(winCss, /\.win-title\s*\{/, "WindowsSettings must not declare global .win-title");
  assert.match(winCss, /\.win-settings-title\s*\{/, "WindowsSettings must declare scoped .win-settings-title");
  const md = readFileSync(path.join(SRC, "lib/media/MediaMarkdown.svelte"), "utf8");
  assert.match(md, /font-family:\s*var\(--font-mono\)/);
});
