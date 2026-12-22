import { ApiError, readTextFile, type ShellBridge } from "./files-api.ts";
import { decodeFileText } from "./files-text-format.ts";

export type DiskVerdict = "free" | "same" | "changed";

/** Reads a file again just before a save, so a write never replaces content the user has not seen.
 *  `expected` is what the editor loaded, or null when it believes the file does not exist yet.
 *  A read that fails for any reason but "not found" throws: an unknown state is not safe to overwrite. */
export async function checkDisk(
  path: string, expected: string | null, signal: AbortSignal, fetcher?: typeof fetch, bridge?: ShellBridge,
): Promise<DiskVerdict> {
  let raw: string;
  try {
    raw = await readTextFile(path, signal, fetcher, bridge);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return "free";
    throw error;
  }
  return expected !== null && decodeFileText(raw).text === decodeFileText(expected).text ? "same" : "changed";
}
