import { HOME } from "./demo-fixtures.ts";
import { publishDemoFile, unpublishDemoFile, type DemoFile } from "./demo-media.ts";

type FsEntry = { name: string; kind: "dir" | "file"; size: number; ext?: string; mtime?: number };

export const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
});

export function normPath(raw: string | null | undefined): string {
  const input = (raw ?? "~").trim();
  const exp = !input || input === "~" ? HOME : input.startsWith("~/") ? `${HOME}/${input.slice(2)}` : input;
  const parts: string[] = [];
  for (const seg of exp.split("/")) if (seg && seg !== ".") seg === ".." ? parts.pop() : parts.push(seg);
  const res = `/${parts.join("/")}`;
  return res === "/" || res === HOME || res.startsWith(`${HOME}/`) ? res : `${HOME}${res}`;
}

export function createVirtualFs() {
  const dirs = new Set<string>([HOME, `${HOME}/projects`, `${HOME}/notes`, `${HOME}/docs`]);
  const files = new Map<string, DemoFile>([
    [`${HOME}/README.md`, "# MSO Demo Workspace\n\nOffline interactive preview using in-memory synthetic data.\n"],
    [`${HOME}/notes.txt`, "Session changes stay in memory and reset on reload.\n"],
    [`${HOME}/projects/mso-status.md`, "# MSO Status\n\n- Svelte 5 static UI\n- 5 OS shells\n- Files, media and creative apps\n"],
    [`${HOME}/notes/welcome.md`, "# Welcome\n\nEdit files, create folders, or switch OS shells offline.\n"],
    [`${HOME}/docs/shortcuts.md`, "# Shortcuts\n\n- Ctrl/Cmd + K: Command palette\n- Shift + ?: Shortcuts\n"],
  ]);
  const ensureParents = (p: string) => { const s = p.split("/").filter(Boolean); for (let i = 1; i < s.length; i++) dirs.add(`/${s.slice(0, i).join("/")}`); };
  const byteSize = (file: DemoFile) => typeof file === "string" ? new TextEncoder().encode(file).byteLength : file.size;
  const put = (path: string, file: DemoFile) => { ensureParents(path); files.set(path, file); publishDemoFile(path, file); };
  for (const [path, file] of files) publishDemoFile(path, file);
  const remove = (rawPath: string): Response => {
    const p = normPath(rawPath);
    if (files.delete(p)) { unpublishDemoFile(p); return json({ ok: true }); }
    if (!dirs.has(p) || p === HOME) return json({ error: "not_found" }, 404);
    const pre = `${p}/`; dirs.delete(p);
    for (const d of [...dirs]) if (d.startsWith(pre)) dirs.delete(d);
    for (const f of [...files.keys()]) if (f.startsWith(pre)) { files.delete(f); unpublishDemoFile(f); }
    return json({ ok: true });
  };
  return {
    list(rawPath: string | null): Response {
      const dir = normPath(rawPath);
      if (!dirs.has(dir)) return json({ error: "not_found" }, 404);
      const pre = `${dir}/`, entries: FsEntry[] = [];
      for (const d of dirs) if (d.startsWith(pre) && !d.slice(pre.length).includes("/")) entries.push({ name: d.slice(pre.length), kind: "dir", size: 0 });
      for (const [f, text] of files) if (f.startsWith(pre) && !f.slice(pre.length).includes("/")) {
        const name = f.slice(pre.length), dot = name.lastIndexOf(".");
        entries.push({ name, kind: "file", size: byteSize(text), ...(dot > 0 ? { ext: name.slice(dot + 1) } : {}) });
      }
      const now = Date.now();
      const ages = [2 * 3_600_000, 26 * 3_600_000, 3 * 86_400_000, 10 * 86_400_000];
      entries.forEach((entry, index) => { entry.mtime = now - ages[index % ages.length]; });
      entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));
      const parent = dir === HOME || dir === "/" ? null : dir.slice(0, dir.lastIndexOf("/")) || HOME;
      return json({ path: dir, parent, roots: [{ label: "Home", path: HOME }, { label: "Projects", path: `${HOME}/projects` }], entries });
    },
    read: (rawPath: string | null) => { const file = files.get(normPath(rawPath)); return typeof file === "string" ? json(file) : json({ error: file ? "binary" : "not_found" }, file ? 415 : 404); },
    raw: (rawPath: string | null) => {
      const file = files.get(normPath(rawPath));
      if (file === undefined) return json({ error: "not_found" }, 404);
      return new Response(file, { headers: { "content-type": typeof file === "string" ? "text/plain; charset=utf-8" : file.type || "application/octet-stream" } });
    },
    upload(form: FormData): Response {
      const dest = normPath(String(form.get("dest") ?? "")), items = form.getAll("file").filter((item) => item instanceof File);
      for (const item of items) put(normPath(`${dest}/${item.name}`), item);
      return json({ written: items.length, failed: [] });
    },
    write: (rawPath: string, content: string) => { const p = normPath(rawPath); put(p, content); return json({ ok: true, path: p }); },
    mkdir(rawPath: string): Response {
      const p = normPath(rawPath);
      if (dirs.has(p) || files.has(p)) return json({ error: "exists" }, 409);
      ensureParents(p);
      dirs.add(p);
      return json({ kind: "dir", path: p });
    },
    remove,
    transfer(fromRaw: string, toRaw: string, move: boolean): Response {
      const from = normPath(fromRaw), to = normPath(toRaw);
      const file = files.get(from);
      if (from === to || to.startsWith(`${from}/`)) return json({ error: "invalid_destination" }, 400);
      if (file !== undefined) { put(to, file); if (move) remove(from); return json({ ok: true }); }
      if (!dirs.has(from)) return json({ error: "not_found" }, 404);
      ensureParents(to); dirs.add(to);
      const pre = `${from}/`;
      for (const d of [...dirs]) if (d.startsWith(pre)) dirs.add(`${to}/${d.slice(pre.length)}`);
      for (const [f, text] of [...files]) if (f.startsWith(pre)) put(`${to}/${f.slice(pre.length)}`, text);
      if (move) remove(from);
      return json({ ok: true });
    },
    search(q: string, rootRaw: string | null): Response {
      const root = normPath(rootRaw ?? HOME), needle = q.trim().toLowerCase();
      if (!needle) return json([]);
      const hits: Array<{ name: string; path: string; kind: "dir" | "file" }> = [];
      for (const d of dirs) if (d.startsWith(`${root}/`) && d.slice(d.lastIndexOf("/") + 1).toLowerCase().includes(needle)) hits.push({ name: d.slice(d.lastIndexOf("/") + 1), path: d, kind: "dir" });
      for (const [f, text] of files) if (f.startsWith(`${root}/`)) {
        const name = f.slice(f.lastIndexOf("/") + 1);
        if (name.toLowerCase().includes(needle) || (typeof text === "string" && text.toLowerCase().includes(needle))) hits.push({ name, path: f, kind: "file" });
      }
      return json(hits);
    },
    usage(rawPath: string | null): Response {
      const root = normPath(rawPath ?? HOME);
      if (!dirs.has(root) && !files.has(root)) return json({ error: "not_found" }, 404);
      let bytes = 0, count = 0, folders = 0;
      for (const d of dirs) if (d === root || d.startsWith(`${root}/`)) folders++;
      for (const [f, text] of files) if (f === root || f.startsWith(`${root}/`)) { bytes += byteSize(text); count++; }
      return json({ path: root, bytes, files: count, dirs: folders });
    },
  };
}
