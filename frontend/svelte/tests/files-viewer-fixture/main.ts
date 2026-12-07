import { mount } from "svelte";
import App from "./App.svelte";

// Synthetic host: listing, quick-look read, raw preview transport and usage.
// Every request is answered here; nothing leaves the page.
const TEXTS: Record<string, string> = {
  "/media/table.csv": "name,note\nAda,x",
  "/media/notes.md": "# Notes\n\n## Details\n\n- item one",
  "/media/page.html": "<h1>Synthetic HTML</h1>",
};

const globalCalls = globalThis as unknown as { __msoCalls?: { method: string; url: string }[] };
globalCalls.__msoCalls = [];

globalThis.fetch = async (input, init) => {
  const url = String(input);
  const method = String(init?.method ?? "GET").toUpperCase();
  globalCalls.__msoCalls!.push({ method, url });
  if (url.startsWith("/api/v1/fs/list")) {
    const path = new URL(url, location.origin).searchParams.get("path") ?? "";
    return Response.json({
      path,
      entries: [
        { name: "table.csv", kind: "file", size: 16, mtime: 1_700_000_000_000 },
        { name: "notes.md", kind: "file", size: 30, mtime: 1_700_000_000_000 },
        { name: "page.html", kind: "file", size: 27, mtime: 1_700_000_000_000 },
      ],
    });
  }
  if (url.startsWith("/api/v1/fs/usage")) return Response.json({ bytes: 1024, files: 3 });
  if (url.startsWith("/api/v1/fs/read")) {
    const path = new URL(url, location.origin).searchParams.get("path") ?? "";
    return Response.json(TEXTS[path] ?? "");
  }
  if (url.startsWith("/api/v1/fs/raw")) {
    const path = new URL(url, location.origin).searchParams.get("path") ?? "";
    return new Response(TEXTS[path] ?? "", { status: 200, headers: { "content-type": "text/plain" } });
  }
  return Response.json({ error: "synthetic fixture: unexpected endpoint" }, { status: 404 });
};

mount(App, { target: document.getElementById("app")! });
