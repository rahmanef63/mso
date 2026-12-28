// SERVER-ONLY. Lets the Rust shell host answer a file read itself (docs/RUST-PORT.md). Bun
// keeps the session check, the per-device limit and the settings; Rust applies the settings
// it gets here to one request and keeps none of them.
import { readlinkSync } from "node:fs";
import { audit } from "./audit";
import { homeDir, readRootList } from "./path-roots";
import { rateLimited } from "./rate-limit";

const READ = "/api/v1/fs/read";
const LIST = "/api/v1/fs/list";
const SEARCH = "/api/v1/fs/search";
const RAW = "/api/v1/fs/raw";
export const NATIVE_FILE_ROUTES: ReadonlySet<string> = new Set([READ, "/api/v1/fs/usage", LIST, SEARCH, RAW]);

// Read is the cheapest way to pull bytes off the host, and it was the one fs route with no
// ceiling: every sibling (write, delete, list, search) is rate-limited, while this one could be
// driven in a loop for a 5 MiB file each time. The window matches the other read-shaped routes;
// the cap is lower than write's 120 because a read returns content rather than an ack.
const FS_READ_MAX = 60;
const FS_READ_WINDOW_MS = 60_000;

/** One budget per device, whichever runtime reads the file. */
export function fileReadLimited(actor: string | null): boolean {
  if (!rateLimited(`fs.read:${actor ?? "anon"}`, FS_READ_MAX, FS_READ_WINDOW_MS)) return false;
  audit({ action: "fs.read", actor, ok: false, detail: "rate-limited" });
  return true;
}

/** Listing and searching share one budget as well. */
export function fileScanLimited(actor: string): boolean {
  return rateLimited(`fs.enumerate:${actor}`, 30, 60_000);
}

/** Rust sorts names by the root rules of Unicode, which English and Indonesian use unchanged. */
function sortsByRootRules(): boolean {
  const { locale, collation } = new Intl.Collator().resolvedOptions();
  return collation === "default" && /^(?:en|id)(?:-|$)/.test(locale);
}

/** The user and mount namespace that a process reads files with. */
export function fileView(): string | null {
  try { return `${process.geteuid?.()}:${readlinkSync("/proc/self/ns/mnt")}`; }
  catch { return null; }
}

/** Settings for one read, or null when Bun has to answer it. Rust must see the same files as
 * this process, and does not know a store that was moved. */
export function nativeFileSettings(view: string | null): string | null {
  const own = fileView();
  if (process.platform !== "linux" || !own || view !== own) return null;
  if (process.env.OS_AGENT_PROFILES_DIR !== undefined || process.env.OS_INFRA_STORE !== undefined) return null;
  return new URLSearchParams([
    // Another name, so that a host from before this setting was ported hands the request back.
    [process.env.OS_FS_ALLOW_SENSITIVE === "1" ? "home-with-sensitive" : "home", homeDir()],
    ["cwd", process.cwd()], ...readRootList().map((root) => ["root", root]),
  ]).toString();
}

export function nativeFileGrant(route: string, view: string | null, actor: string | null): Response {
  const headers = new Headers({ "Cache-Control": "no-store", "X-MSO-Native-Files": route });
  if (!actor) return new Response(null, { status: 401, headers });
  const settings = route === LIST && !sortsByRootRules() ? null : nativeFileSettings(view);
  if (!settings) return new Response(null, { status: 403 });
  if (route === READ && fileReadLimited(actor)) return new Response(null, { status: 429, headers });
  if ((route === LIST || route === SEARCH) && fileScanLimited(actor)) return new Response(null, { status: 429, headers });
  // Open files are counted per device where they are opened, so that needs a name for the device.
  headers.set("X-MSO-Native-Files-Policy", route === RAW ? `${settings}&${new URLSearchParams({ reader: actor })}` : settings);
  return new Response(null, { status: 204, headers });
}
