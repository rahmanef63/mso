import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const staticDir = path.join(root, "frontend/svelte/static");

it("lists only icons that ship, at the size each one declares", () => {
  const manifest = JSON.parse(readFileSync(path.join(staticDir, "manifest.webmanifest"), "utf8")) as {
    id: string; icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
  };
  expect(manifest.id).toBe("/");
  expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  expect(manifest.icons.filter((icon) => icon.type === "image/png").map((icon) => icon.sizes)).toEqual(["192x192", "512x512"]);
  for (const icon of manifest.icons) {
    const file = [staticDir, path.join(root, "public")].map((dir) => path.join(dir, icon.src)).find(existsSync);
    expect(file, icon.src).toBeTruthy();
    if (icon.type !== "image/png") continue;
    const png = readFileSync(file!);
    expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(icon.sizes);
  }
});

it("ships a 180px touch icon at the path iOS requests", () => {
  const png = readFileSync(path.join(staticDir, "apple-touch-icon.png"));
  expect(png.readUInt32BE(16)).toBe(180);
});
