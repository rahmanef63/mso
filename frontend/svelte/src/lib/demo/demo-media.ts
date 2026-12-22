/**
 * `<img>`, `<audio>` and download links do not go through `fetch`, so the demo interceptor
 * never sees them. Demo files publish their content here and elements get a local URL instead.
 */
export type DemoFile = string | Blob;

const HOME_DIR = "/home/demo";
const published = new Map<string, DemoFile>();
const objectUrls = new Map<string, string>();
let active = false;

export function setDemoMedia(on: boolean): void {
  active = on;
  if (on) return;
  for (const path of [...published.keys()]) unpublishDemoFile(path);
}

export function demoMediaActive(): boolean { return active; }

export function publishDemoFile(path: string, file: DemoFile): void {
  if (!active) return;
  unpublishDemoFile(path);
  published.set(path, file);
}

export function unpublishDemoFile(path: string): void {
  published.delete(path);
  const url = objectUrls.get(path);
  if (url) URL.revokeObjectURL(url);
  objectUrls.delete(path);
}

/** A local URL for an element, or an empty data URL that fails like a missing file would. */
export function demoElementUrl(rawPath: string): string {
  const trimmed = rawPath.trim();
  const path = trimmed.startsWith("~/") ? `${HOME_DIR}/${trimmed.slice(2)}` : trimmed;
  const file = published.get(path);
  if (file === undefined) return "data:,";
  if (typeof file === "string") return `data:text/plain;charset=utf-8,${encodeURIComponent(file)}`;
  const url = objectUrls.get(path) ?? URL.createObjectURL(file);
  objectUrls.set(path, url);
  return url;
}
