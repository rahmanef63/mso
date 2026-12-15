// Wallpaper URLs referenced by the shipped style sheets must point at real
// files, and any cache-busting hash they carry must match the current bytes.
// Wallpapers are served `Cache-Control: no-cache` (only /_app/immutable/ is
// immutable), so a stale `?v=` is not required — but if one is present it must
// be truthful rather than a hash nobody re-derives.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const SHEETS = ["frontend/svelte/src/styles.css", "frontend/svelte/src/lib/shell/os-chrome.css"];
const references = SHEETS.flatMap(sheet =>
  [...readFileSync(sheet, "utf8").matchAll(/\/wallpapers\/([a-z0-9-]+\.webp)(?:\?v=([a-z0-9]+))?/g)].map(
    ([url, name, version]) => ({ sheet, url, name, version }),
  ),
);

describe("wallpaper references in shipped style sheets", () => {
  it("resolves every referenced wallpaper to a file on disk", () => {
    expect(references.length).toBeGreaterThan(0);
    for (const { sheet, url, name } of references) {
      expect(existsSync(join("public/wallpapers", name)), `${sheet}: ${url} has no file`).toBe(true);
    }
  });

  it.each(["aurora.webp", "aurora-dark.webp"])("%s version hash, when present, matches its bytes", name => {
    const digest = createHash("sha256").update(readFileSync(`public/wallpapers/${name}`)).digest("hex").slice(0, 12);
    for (const reference of references.filter(entry => entry.name === name && entry.version)) {
      expect(reference.version, `${reference.sheet}: ${reference.url}`).toBe(digest);
    }
  });
});

it.each(["aurora", "aurora-dark", "win11", "ios", "material"])(
  "keeps %s sharp on high density screens and below 64 KiB",
  async (id) => {
    const bytes = readFileSync(`public/wallpapers/${id}.webp`);
    const { width, height, format } = await sharp(bytes).metadata();
    const portrait = id === "ios" || id === "material";
    expect(format).toBe("webp");
    expect(width).toBeGreaterThanOrEqual(portrait ? 1200 : 2560);
    expect(height).toBeGreaterThanOrEqual(portrait ? 2560 : 1440);
    expect(bytes.length).toBeLessThan(64 * 1024);
  },
);
