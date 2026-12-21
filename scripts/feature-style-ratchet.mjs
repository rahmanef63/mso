// Fixed style counters for scripts/check-features.mjs. Shell presentation tokens
// (frontend/svelte/src/lib/shell/feature-surface.css) only reach a feature that reads them, so a
// fixed corner radius or a pixel font size in a feature module looks the same in every shell.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set(["node_modules", ".svelte-kit", "build", ".git", "coverage"]);
const SHAPE_RADIUS = /^(?:0|0px|none|inherit|initial|unset|50%|999px|9999px)$/i;

/** @param {string} dir @param {string[]} [out] @returns {string[]} */
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** @param {string} value */
export function isFixedRadius(value) {
  const v = value.trim().replace(/\s*!important$/i, "");
  if (!v || SHAPE_RADIUS.test(v)) return false;
  if (!v.includes("var(")) return /\d/.test(v);
  // A token can contain a numeric fallback, or precede a fixed corner in a shorthand.
  // Skip the whole balanced var() only, including any nested fallback functions.
  let literal = "";
  let depth = 0;
  for (let i = 0; i < v.length; i++) {
    if (depth) {
      if (v[i] === "(") depth++;
      if (v[i] === ")") depth--;
    } else if (v.startsWith("var(", i)) {
      depth = 1;
      i += 3;
      literal += " ";
    } else {
      literal += v[i];
    }
  }
  return literal.split(/[\s/]+/).some((part) => /\d/.test(part) && !SHAPE_RADIUS.test(part));
}

/** @param {string} value */
export function isPixelFontSize(value) {
  return /^\d*\.?\d+px\b/.test(value.trim());
}

/**
 * @param {string} slicesDir
 * @param {string[]} slices
 * @returns {{ radius: number, pixelFont: number, bySlice: Record<string, { radius: number, pixelFont: number }> }}
 */
export function fixedStyleDeclarations(slicesDir, slices) {
  /** @type {Record<string, { radius: number, pixelFont: number }>} */
  const bySlice = {};
  let radius = 0;
  let pixelFont = 0;
  for (const slice of slices) {
    let sliceRadius = 0;
    let sliceFont = 0;
    for (const file of walk(path.join(slicesDir, slice)).filter((f) => /\.(svelte|css)$/.test(f))) {
      const content = readFileSync(file, "utf8")
        .replace(/<!-{2}[\s\S]*?-{2}>/g, " ")
        .replace(/\/\*[\s\S]*?\*\//g, " ");
      for (const match of content.matchAll(/(?<![\w-])border-radius\s*:\s*([^;}\n]+)/g)) if (isFixedRadius(match[1])) sliceRadius++;
      for (const match of content.matchAll(/(?<![\w-])font-size\s*:\s*([^;}\n]+)/g)) if (isPixelFontSize(match[1])) sliceFont++;
    }
    if (sliceRadius || sliceFont) bySlice[slice] = { radius: sliceRadius, pixelFont: sliceFont };
    radius += sliceRadius;
    pixelFont += sliceFont;
  }
  return { radius, pixelFont, bySlice };
}
