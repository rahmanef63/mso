import { promises as fs } from "node:fs";
import path from "node:path";
import type { FsList } from "@/lib/contracts/os-api";
import { directoryCredentialCheck } from "./path-credentials";
import { HostError } from "./host-error";
import { homeDir, isUnderRoot, readRootList, isCredentialPath, resolveReadable, resolveRoots } from "./paths";
import { projectAliasTarget } from "./project-aliases";
import { descriptorPath, pinDirectory } from "./fs-descriptors";

const STAT_BATCH = 4;
const MAX_ENTRIES = 10_000, MAX_BYTES = 256 * 1024, TIME_MS = 5_000;
let active = 0;
// ponytail: two process-wide scans; per-tenant admission if tenant browsing is added.
async function bounded<T>(signal: AbortSignal | undefined, run: (charge: (bytes?: number) => void) => Promise<T>): Promise<T> {
  if (active >= 2) throw new HostError("Filesystem enumeration busy", 429);
  active++;
  const deadline = Date.now() + TIME_MS;
  let entries = 0, bytes = 0;
  const charge = (size = 0) => {
    if (signal?.aborted) throw new HostError("Filesystem enumeration cancelled", 408);
    if (Date.now() > deadline || ++entries > MAX_ENTRIES || (bytes += size) > MAX_BYTES)
      throw new HostError("Filesystem enumeration budget exceeded; choose a narrower directory", 413);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = run(charge).then((value) => {
    if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) throw new HostError("Filesystem response budget exceeded", 413);
    return value;
  }).finally(() => { active--; });
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new HostError("Filesystem enumeration deadline exceeded", 408)), TIME_MS);
    })]);
  } finally { clearTimeout(timer); }
}

/** A link opens as its target. One that is broken or leaves the read roots keeps the
 * generic folder kind, so the listing says nothing about what lies outside. */
async function linkKind(link: string): Promise<"dir" | "file"> {
  const target = await resolveReadable(link).catch(() => null);
  const stat = target ? await fs.stat(target).catch(() => null) : null;
  return stat && !stat.isDirectory() ? "file" : "dir";
}

export async function listDir(requested: string, includeHidden = true, signal?: AbortSignal): Promise<FsList> {
  return bounded(signal, async (charge) => {
    charge();
    const roots = readRootList();
    const start = (!requested || requested === "~") && !roots.some((root) => isUnderRoot(homeDir(), root)) ? roots[0] : requested || "~";
    const held = await pinDirectory(await resolveReadable(start), false);
    try {
      const real = await descriptorPath(held.handle, false);
      const entries: FsList["entries"] = [];
      const pending: { name: string; kind: "dir" | "file"; ext?: string }[] = [];
      const base = `/proc/self/fd/${held.handle.fd}`;
      const hidden = directoryCredentialCheck(real);
      const dir = await fs.opendir(base);
      for await (const e of dir) {
        charge();
        if ((!includeHidden && e.name.startsWith(".")) || hidden(path.join(real, e.name))) continue;
        // Reject the overflow before any stat. Statting thousands of names blows the 5s deadline and turns this 413 into a 408.
        if (pending.length >= 1000) throw new HostError("Directory exceeds 1000 entries; choose a narrower directory", 413);
        pending.push({ name: e.name, kind: e.isDirectory() || e.isSymbolicLink() ? "dir" : "file", ext: e.name.includes(".") ? e.name.split(".").pop() : undefined });
      }
      // Keep metadata on the pinned directory. Drain every batch before release,
      // even if cancellation or the byte budget stops delivery mid-batch.
      for (let offset = 0; offset < pending.length; offset += STAT_BATCH) {
        const batch = pending.slice(offset, offset + STAT_BATCH);
        const stats = await Promise.all(batch.map(({ name }) => fs.lstat(path.join(base, name)).catch(() => null)));
        for (const [index, item] of batch.entries()) {
          const stat = stats[index];
          const entry = {
            name: item.name, kind: stat?.isSymbolicLink() ? await linkKind(path.join(real, item.name)) : item.kind,
            size: stat?.size ?? 0, ext: item.ext,
            ...(stat && Number.isFinite(stat.mtimeMs) ? { mtime: stat.mtimeMs } : {}),
          };
          charge(Buffer.byteLength(JSON.stringify(entry)));
          entries.push(entry);
        }
      }
      if (await descriptorPath(held.handle, false) !== real) throw new HostError("Directory changed during enumeration", 409);
      entries.sort((a, b) => a.kind !== b.kind ? (a.kind === "dir" ? -1 : 1) : a.name.localeCompare(b.name));
      const candidate = path.dirname(real);
      const parent = candidate === real ? null : await resolveReadable(candidate).catch(() => null);
      return { path: real, entries, roots: resolveRoots(), parent };
    } finally { await held.handle.close(); }
  });
}

const SEARCH_SKIP = new Set(["node_modules", ".git", ".next", "dist", "build", ".cache", "vendor", ".pnpm-store", ".turbo"]);
export async function searchFs(query: string, opts: { root?: string; max?: number; maxDepth?: number; signal?: AbortSignal } = {}): Promise<{ name: string; path: string; kind: "dir" }[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return bounded(opts.signal, async (charge) => {
    const root = await resolveReadable(opts.root ?? "~/projects");
    const max = Number.isFinite(opts.max) ? Math.max(1, Math.min(100, Math.trunc(opts.max!))) : 30;
    const maxDepth = Number.isFinite(opts.maxDepth) ? Math.max(0, Math.min(8, Math.trunc(opts.maxDepth!))) : 6;
    const out: { name: string; path: string; kind: "dir" }[] = [];
    const alias = projectAliasTarget(query);
    if (alias) {
      charge();
      const candidate = await resolveReadable(path.join(root, alias)).catch(() => null);
      if (candidate && (await fs.stat(candidate).catch(() => null))?.isDirectory()) return [{ name: alias, path: candidate, kind: "dir" }];
    }
    async function walk(dirPath: string, depth: number): Promise<void> {
      if (out.length >= max || depth > maxDepth) return;
      charge();
      const authorizedPath = await resolveReadable(dirPath).catch(() => null);
      if (!authorizedPath) return;
      const held = await pinDirectory(authorizedPath, false).catch(() => null);
      if (!held) return;
      try {
        const real = await descriptorPath(held.handle, false);
        const dir = await fs.opendir(`/proc/self/fd/${held.handle.fd}`).catch(() => null);
        if (!dir) return;
        for await (const e of dir) {
          charge();
          if (out.length >= max) return;
          const hitPath = path.join(real, e.name);
          if (!e.isDirectory() || isCredentialPath(hitPath)) continue;
          if (e.name.toLowerCase().includes(q)) {
            const hit = { name: e.name, path: hitPath, kind: "dir" as const };
            charge(Buffer.byteLength(JSON.stringify(hit)));
            out.push(hit);
          }
          if (!SEARCH_SKIP.has(e.name) && !e.name.startsWith(".")) await walk(hitPath, depth + 1);
        }
      } finally { await held.handle.close(); }
    }
    await walk(root, 0);
    return out;
  });
}
