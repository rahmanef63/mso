import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { PUBLIC_ASSET_ENTRIES } from "../frontend/svelte/tooling/public-assets.mjs";

const root = path.resolve(import.meta.dirname, "..");
const publicDir = path.join(root, "public");

it("lists only icons that ship, at the size each one declares", () => {
  const manifest = JSON.parse(readFileSync(path.join(root, "frontend/svelte/static/manifest.webmanifest"), "utf8")) as {
    id: string; icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
  };
  expect(manifest.id).toBe("/");
  expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  expect(manifest.icons.filter((icon) => icon.type === "image/png").map((icon) => icon.sizes)).toEqual(["192x192", "512x512"]);
  for (const icon of manifest.icons) {
    const file = path.join(publicDir, icon.src);
    expect(existsSync(file), icon.src).toBe(true);
    expect(PUBLIC_ASSET_ENTRIES).toContain(path.basename(file));
    if (icon.type !== "image/png") continue;
    const png = readFileSync(file);
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
  }
});

it("ships a 180px touch icon at the path iOS requests", () => {
  const png = readFileSync(path.join(publicDir, "apple-touch-icon.png"));
  expect(png.readUInt32BE(16)).toBe(180);
  expect(PUBLIC_ASSET_ENTRIES).toContain("apple-touch-icon.png");
});
