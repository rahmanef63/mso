import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { OsConfig } from "./store-types";

// Durable file I/O for the provider-credential store. The service process is the
// only writer, so one in-process queue makes every read-modify-write atomic.

/** "No file yet" is the only failure that may look like an empty store. */
export async function readConfigFile(file: string): Promise<OsConfig> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error("config store is unreadable; stored credentials were left unchanged");
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as OsConfig;
  } catch { /* reported below, without echoing credential bytes */ }
  throw new Error("config store is corrupt; stored credentials were left unchanged");
}

async function replaceConfigFile(file: string, next: OsConfig): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  // Exclusive, unpredictable sibling: a leftover staging file can neither lend its
  // mode to the store nor be renamed away by another writer.
  const tmp = `${file}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600, flag: "wx" });
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

let writeChain: Promise<unknown> = Promise.resolve();

/** Merge the patch computed from the CURRENT file contents, one writer at a time. */
export function mutateConfigFile(file: string, patch: (current: OsConfig) => OsConfig | Promise<OsConfig>): Promise<void> {
  const run = writeChain.then(async () => {
    const current = await readConfigFile(file);
    await replaceConfigFile(file, { ...current, ...await patch(current) });
  });
  writeChain = run.catch(() => undefined);
  return run;
}
