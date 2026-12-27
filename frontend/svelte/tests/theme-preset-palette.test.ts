import assert from "node:assert/strict";
import test from "node:test";
import {
  applyThemePresetToDom, buildThemePresetCss, findThemePreset, PRESET_STYLE_ID,
} from "../src/lib/settings/theme-presets.ts";

const preset = findThemePreset("modern-minimal")!;
const css = buildThemePresetCss(preset);
const apple = '.workspace:where([data-chrome="macos"], [data-chrome="ios"])';

function declarations(selector: string) {
  const start = css.indexOf(selector + " {");
  assert.notEqual(start, -1, "missing selector " + selector);
  return css.slice(start, css.indexOf("}", start));
}

test("preset surfaces follow the selected light or dark palette on Apple workspaces only", () => {
  for (const mode of ["light", "dark"] as const) {
    const root = declarations(`:root[data-theme="${mode}"]`);
    assert.ok(root.includes("--surface: " + preset[mode].bg + ";"));
    assert.ok(root.includes("--panel-solid: " + preset[mode].card + ";"));
    assert.ok(root.includes("--text: " + preset[mode].fg + ";"));
    assert.ok(root.includes("--accent-text: " + preset[mode].primaryFg + ";"));
  }
  assert.ok(declarations(':root:not([data-theme="light"])').includes("--surface: " + preset.dark.bg + ";"));
  const surfaces = declarations(apple);
  assert.ok(surfaces.includes("--bg: var(--panel-solid, var(--surface));"));
  assert.ok(surfaces.includes("--grouped: var(--surface, var(--bg));"));
  assert.ok(surfaces.includes("--card: var(--bg);"));
  for (const block of css.split("}")) {
    if (/--(?:bg|card|grouped|elev|sidebar|label2?|sep):/.test(block)) assert.ok(block.includes(apple));
  }
});

test("high contrast keeps native label and separator colors and reduced glass uses opaque surfaces", () => {
  const regular = declarations(':root:not([data-high-contrast="true"]) ' + apple);
  assert.ok(regular.includes("--label: var(--text);"));
  assert.ok(regular.includes("--sep: var(--border);"));
  const contrast = declarations(':root[data-high-contrast="true"] ' + apple);
  assert.ok(contrast.includes("--muted: var(--label2);"));
  assert.ok(contrast.includes("--border: var(--sep);"));
  const opaque = declarations(':root[data-reduce-glass="true"] ' + apple);
  for (const name of ["panel", "window-bg", "window-head", "glass-card"]) {
    assert.ok(opaque.includes("--" + name + ": var(--bg);"));
  }
  assert.doesNotMatch(css, /:focus|outline:|--(?:danger|ok|warn):/);
});

test("switching presets reuses one style and clearing removes all palette overrides", (t) => {
  const styles = new Map<string, { id: string; textContent: string }>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  });
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    getElementById: (id: string) => styles.get(id),
    createElement: () => ({ id: "", textContent: "", remove() { styles.delete(this.id); } }),
    head: { appendChild: (style: { id: string; textContent: string }) => styles.set(style.id, style) },
  } });
  assert.equal(applyThemePresetToDom(null), false);
  assert.equal(styles.size, 0);
  assert.equal(applyThemePresetToDom(preset.name), true);
  const sheet = styles.get(PRESET_STYLE_ID);
  assert.equal(sheet?.textContent, css);
  assert.equal(applyThemePresetToDom("vercel"), true);
  assert.equal(styles.get(PRESET_STYLE_ID), sheet);
  assert.equal(sheet?.textContent, buildThemePresetCss(findThemePreset("vercel")!));
  assert.equal(applyThemePresetToDom(null), false);
  assert.equal(styles.size, 0);
});
