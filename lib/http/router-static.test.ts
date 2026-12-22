import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { dispatchMsoRequest } from "./router";

const tmpRoots: string[] = [];

function createBuildRoot(): string {
  const root = fs.mkdtempSync(path.join(process.cwd(), ".tmp-router-static-"));
  tmpRoots.push(root);
  fs.mkdirSync(path.join(root, "frontend/svelte/build/_app/immutable/chunks"), { recursive: true });
  return root;
}

afterEach(() => {
  for (const dir of tmpRoots.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("router async static serving, caching, ETag, and compression", () => {
  it("uses async file descriptor reads instead of readFileSync/statSync/existsSync", () => {
    const routerSource = fs.readFileSync(new URL("./router.ts", import.meta.url), "utf8");
    const staticSource = fs.readFileSync(new URL("./static-assets.ts", import.meta.url), "utf8");
    expect(staticSource).toContain("fs.promises.open");
    for (const source of [routerSource, staticSource]) {
      expect(source).not.toContain("readFileSync(");
      expect(source).not.toContain("existsSync(");
      expect(source).not.toContain("statSync(");
    }
  });

  it("sets immutable Cache-Control, ETag, and 304 Not Modified on /_app/immutable/* assets", async () => {
    const root = createBuildRoot();
    const chunkPath = path.join(root, "frontend/svelte/build/_app/immutable/chunks/app.js");
    fs.writeFileSync(chunkPath, "export const v = 1;");

    const first = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app/immutable/chunks/app.js", {
        headers: { host: "mso.example.com" },
      }),
      root,
    );
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(first.headers.get("vary")).toContain("Accept-Encoding");
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(await first.text()).toBe("export const v = 1;");

    const notModified = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app/immutable/chunks/app.js", {
        headers: { host: "mso.example.com", "if-none-match": etag! },
      }),
      root,
    );
    expect(notModified.status).toBe(304);
    expect(notModified.headers.get("etag")).toBe(etag);
    expect(await notModified.text()).toBe("");

    const head = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app/immutable/chunks/app.js", {
        method: "HEAD",
        headers: { host: "mso.example.com" },
      }),
      root,
    );
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    expect(await head.text()).toBe("");
  });

  it("returns 404 (never SPA HTML without CSP) for missing /_app/immutable/* paths with or without extension", async () => {
    const root = createBuildRoot();
    fs.writeFileSync(
      path.join(root, "frontend/svelte/build/index.html"),
      "<!doctype html><html><body><script>boot()</script></body></html>",
    );

    for (const missingPath of ["/_app/immutable/missing-no-ext", "/_app/immutable/missing.js", "/_app/immutable/"]) {
      const res = await dispatchMsoRequest(
        new Request(`https://mso.example.com${missingPath}`, { headers: { host: "mso.example.com" } }),
        root,
      );
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe("Not Found");
    }

    // Prefix-boundary collision inside /_app/ returns 404 (never SPA HTML) AND still carries CSP + XFO.
    const appSibling = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app/immutable-evil", { headers: { host: "mso.example.com" } }),
      root,
    );
    expect(appSibling.status).toBe(404);
    expect(appSibling.headers.get("cache-control")).toBe("no-store");
    expect(appSibling.headers.get("content-security-policy")).toMatch(/'nonce-[^']+'/);
    expect(appSibling.headers.get("x-frame-options")).toBe("DENY");

    // Prefix-boundary collision outside /_app/ serves SPA HTML with full CSP + nonce + XFO.
    const spaSibling = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app-evil", { headers: { host: "mso.example.com" } }),
      root,
    );
    expect(spaSibling.status).toBe(200);
    expect(spaSibling.headers.get("content-security-policy")).toMatch(/'nonce-[^']+'/);
    expect(spaSibling.headers.get("x-frame-options")).toBe("DENY");
  });

  it("serves the app for a page load of an app URL that names a file, and 404s the same path as an asset", async () => {
    const root = createBuildRoot();
    fs.writeFileSync(path.join(root, "frontend/svelte/build/index.html"), "<!doctype html><p>app</p>");
    const get = (pathname: string, headers: Record<string, string>) => dispatchMsoRequest(
      new Request(`https://mso.example.com${pathname}`, { headers: { host: "mso.example.com", ...headers } }), root);
    for (const pathname of ["/editor/home/me/notes.txt", "/files/home/me/.config"]) {
      for (const headers of [{ "sec-fetch-dest": "document", accept: "*/*" }, { accept: "text/html,*/*" }] as Record<string, string>[]) {
        const page = await get(pathname, headers);
        expect(page.status).toBe(200);
        expect(page.headers.get("content-type")).toContain("text/html");
        expect(page.headers.get("content-security-policy")).toContain("nonce-");
      }
      expect((await get(pathname, { "sec-fetch-dest": "image", accept: "text/html" })).status).toBe(404);
      expect((await get(pathname, { accept: "*/*" })).status).toBe(404);
    }
    expect((await get("/_app/immutable/chunks/gone.js", { "sec-fetch-dest": "document", accept: "text/html" })).status).toBe(404);
  });

  it("sets no-cache on HTML and preserves private page cache headers + merged Vary for Accept: text/html", async () => {
    const root = createBuildRoot();
    fs.writeFileSync(
      path.join(root, "frontend/svelte/build/index.html"),
      "<!doctype html><html><body><script>boot()</script></body></html>",
    );

    const plain = await dispatchMsoRequest(
      new Request("https://mso.example.com/", { headers: { host: "mso.example.com" } }),
      root,
    );
    expect(plain.status).toBe(200);
    expect(plain.headers.get("cache-control")).toBe("no-cache");
    expect(plain.headers.get("x-frame-options")).toBe("DENY");

    const nav = await dispatchMsoRequest(
      new Request("https://mso.example.com/", {
        headers: { host: "mso.example.com", accept: "text/html" },
      }),
      root,
    );
    expect(nav.status).toBe(200);
    expect(nav.headers.get("cache-control")).toBe("private, no-store, max-age=0, must-revalidate");
    const vary = (nav.headers.get("vary") ?? "").toLowerCase();
    expect(vary).toContain("accept-encoding");
    expect(vary).toContain("cookie");
  });

  it("serves pre-compressed .br and .gz variants and negotiates on-the-fly compression for large assets", async () => {
    const root = createBuildRoot();
    const prePath = path.join(root, "frontend/svelte/build/_app/immutable/chunks/pre.js");
    const preSource = "export const pre = 'hello precompressed asset';";
    fs.writeFileSync(prePath, preSource);
    fs.writeFileSync(`${prePath}.br`, zlib.brotliCompressSync(Buffer.from(preSource)));
    fs.writeFileSync(`${prePath}.gz`, zlib.gzipSync(Buffer.from(preSource)));

    const brRes = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app/immutable/chunks/pre.js", {
        headers: { host: "mso.example.com", "accept-encoding": "gzip, br" },
      }),
      root,
    );
    expect(brRes.status).toBe(200);
    expect(brRes.headers.get("content-encoding")).toBe("br");
    expect(brRes.headers.get("content-type")).toBe("application/javascript; charset=utf-8");
    const brBody = Buffer.from(await brRes.arrayBuffer());
    expect(zlib.brotliDecompressSync(brBody).toString("utf8")).toBe(preSource);

    const gzRes = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app/immutable/chunks/pre.js", {
        headers: { host: "mso.example.com", "accept-encoding": "gzip" },
      }),
      root,
    );
    expect(gzRes.status).toBe(200);
    expect(gzRes.headers.get("content-encoding")).toBe("gzip");
    const gzBody = Buffer.from(await gzRes.arrayBuffer());
    expect(zlib.gunzipSync(gzBody).toString("utf8")).toBe(preSource);
    expect(brRes.headers.get("etag")).not.toBe(gzRes.headers.get("etag"));

    // Dynamic compression for an uncompressed >= 1 KiB asset.
    const bigPath = path.join(root, "frontend/svelte/build/_app/immutable/chunks/big.js");
    const bigSource = `export const big = "${"a".repeat(2048)}";`;
    fs.writeFileSync(bigPath, bigSource);
    const dynRes = await dispatchMsoRequest(
      new Request("https://mso.example.com/_app/immutable/chunks/big.js", {
        headers: { host: "mso.example.com", "accept-encoding": "gzip" },
      }),
      root,
    );
    expect(dynRes.status).toBe(200);
    expect(dynRes.headers.get("content-encoding")).toBe("gzip");
    const dynBody = Buffer.from(await dynRes.arrayBuffer());
    expect(zlib.gunzipSync(dynBody).toString("utf8")).toBe(bigSource);
  });
});
