import { setDemoMedia } from "./demo-media.ts";

export type PreviewDevice = "desktop" | "tablet" | "phone";
export const PREVIEW_WIDTHS = { tablet: 820, phone: 390 };

/** Match the demo device selector on first load. Never override a live session. */
export function initialPreviewDevice(active: boolean, search: string): PreviewDevice {
  const device = active && new URLSearchParams(search).get("device");
  return device === "phone" || device === "tablet" ? device : "desktop";
}

/** A Files review link can start iPadOS at the available window width.
 *  Keep this opt-in confined to the offline build and this initial route. */
export function isFilesIPadPreview(buildMode: string, location: Pick<Location, "pathname" | "search">): boolean {
  return buildMode === "demo" && /^\/files\/?$/.test(location.pathname)
    && new URLSearchParams(location.search).get("device") === "ipad";
}

export function previewWidth(device: PreviewDevice, available: number): number {
  return device === "desktop" ? available : Math.min(available, PREVIEW_WIDTHS[device]);
}

let savedFetch: typeof fetch | null = null, installedFetch: typeof fetch | null = null;
let savedXhr: typeof XMLHttpRequest | undefined;

type LocationLike = { search?: string } | null | undefined;

export function isDemoMode(locationLike?: LocationLike, buildMode?: string): boolean {
  const mode = buildMode ?? (typeof (globalThis as Record<string, unknown>).__MSO_BUILD_MODE__ === "string"
    ? String((globalThis as Record<string, unknown>).__MSO_BUILD_MODE__) : undefined);
  if (mode === "demo") return true;
  // Opening an app rewrites the address without ?demo=1; the running demo stays a demo.
  if (locationLike === undefined && buildMode === undefined && installedFetch) return true;
  const loc = locationLike === undefined ? ("location" in globalThis ? (globalThis.location as LocationLike) : null) : locationLike;
  const raw = typeof loc?.search === "string" ? new URLSearchParams(loc.search).get("demo") : null;
  return raw === "1" || raw?.toLowerCase() === "true";
}

// Install the interceptor synchronously. A demo request must never fall through
// to the host, even while the offline data is loading or if the import fails.
// Each installation shares one in-memory workspace across concurrent requests.
export function createDemoFetch(baseFetch?: typeof fetch): typeof fetch {
  let responder: Promise<typeof fetch> | undefined;
  return async (input, init) => {
    responder ??= import("./demo-responses.ts").then(mod => mod.createDemoResponder(baseFetch));
    const handle = await responder;
    (init?.signal ?? (input instanceof Request ? input.signal : null))?.throwIfAborted();
    return handle(input, init);
  };
}

export function installDemoFetch(baseFetch?: typeof fetch): typeof fetch {
  if (installedFetch && globalThis.fetch === installedFetch) return installedFetch;
  savedFetch = globalThis.fetch; installedFetch = createDemoFetch(baseFetch ?? savedFetch); globalThis.fetch = installedFetch;
  // Upload progress uses XHR, which would reach the host. Without it callers fall back to fetch.
  savedXhr = globalThis.XMLHttpRequest;
  if (savedXhr) (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = undefined;
  setDemoMedia(true);
  return installedFetch;
}
export function uninstallDemoFetch(): void {
  if (savedFetch && globalThis.fetch === installedFetch) {
    globalThis.fetch = savedFetch;
    if (savedXhr) globalThis.XMLHttpRequest = savedXhr;
    setDemoMedia(false);
  }
  savedFetch = null; installedFetch = null; savedXhr = undefined;
}
