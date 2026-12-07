import { mount } from "svelte";
import App from "./App.svelte";

// Synthetic directory listing and file reads for the viewer. It answers only
// /api/v1/fs/list and /api/v1/fs/read; anything else falls through untouched.
const realFetch = globalThis.fetch.bind(globalThis);
const TEXTS: Record<string, string> = {
  "/media/notes.txt": "hello from a text file",
  "/media/notes.md": "# Notes\n\n## Details\n\n- first **bold** item\n- second `code` item\n\n```js\nconst x = 1;\n```\n\nLiteral <script>alert(1)</script> stays text and [link](https://example.invalid) is a label.",
  "/media/page.html": "<h1>Synthetic HTML</h1>",
  "/media/large.csv": Array.from({ length: 600 }, (_, i) => `r${i},c${i}`).join("\n"),
  "/media/bom.csv": "\uFEFFname,note\nAda,x",
  "/media/big.md": Array.from({ length: 600 }, (_, i) => `# h${i}`).join("\n"),
  "/media/table.csv": 'name,note\n"Ada, A.","line1\nline2"\n"<b>bold</b>","say ""hi"""',
};
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("/api/v1/fs/list")) {
    const path = new URL(url, location.origin).searchParams.get("path") ?? "";
    return Response.json({
      path,
      entries: [
        { name: "one.png", kind: "file", size: 10, mtime: 1_700_000_000_000 },
        { name: "two.png", kind: "file", size: 10, mtime: 1_700_000_000_000 },
        { name: "three.png", kind: "file", size: 10, mtime: 1_700_000_000_000 },
        { name: "notes.txt", kind: "file", size: 4, mtime: 1_700_000_000_000 },
        { name: "notes.md", kind: "file", size: 4, mtime: 1_700_000_000_000 },
        { name: "page.html", kind: "file", size: 4, mtime: 1_700_000_000_000 },
        { name: "big.txt", kind: "file", size: 655360, mtime: 1_700_000_000_000 },
        { name: "table.csv", kind: "file", size: 60, mtime: 1_700_000_000_000 },
        { name: "large.csv", kind: "file", size: 8000, mtime: 1_700_000_000_000 },
        { name: "bom.csv", kind: "file", size: 30, mtime: 1_700_000_000_000 },
        { name: "big.md", kind: "file", size: 4200, mtime: 1_700_000_000_000 },
      ],
    });
  }
  if (url.startsWith("/api/v1/fs/raw")) {
    const path = new URL(url, location.origin).searchParams.get("path") ?? "";
    if (path === "/media/big.txt") {
      // 640 KiB in 64 KiB chunks with no Content-Length: the viewer must cap the
      // stream itself at 512 KiB and cancel the reader.
      const chunk = new Uint8Array(64 * 1024).fill(120);
      let sent = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= 10) { controller.close(); return; }
          sent += 1;
          controller.enqueue(chunk);
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/plain" } });
    }
    return new Response(TEXTS[path] ?? "", { status: 200, headers: { "content-type": "text/plain" } });
  }
  if (url.startsWith("/api/v1/fs/read")) {
    const path = new URL(url, location.origin).searchParams.get("path") ?? "";
    return Response.json(TEXTS[path] ?? "");
  }
  return realFetch(input as RequestInfo, init);
};

const target = document.getElementById("app");
if (!target) throw new Error("fixture target missing");
mount(App, { target });
