// mso service worker — build __MSO_BUILD_ID__
const CACHE = "mso-__MSO_BUILD_ID__";
// The two names here until 2026-07-30 were "/icon-192.png" and "/icon-512.png", which
// do not exist and never did — app/manifest.ts has always pointed at the SVGs. Next's
// catch-all answers an unknown path with the app HTML and a 200, so addAll() did not
// throw; it quietly cached the HTML shell under two icon URLs, which is exactly what
// the comment above promises this never does.
const ASSETS = ["/icon.svg","/icon-maskable.svg","/manifest.webmanifest","/app-icons/assistant.webp","/app-icons/claude.webp","/app-icons/code.webp","/app-icons/create.webp","/app-icons/docs.webp","/app-icons/files.webp","/app-icons/launchpad.webp","/app-icons/links.webp","/app-icons/mission-control.webp","/app-icons/monitor.webp","/app-icons/reel.webp","/app-icons/settings.webp","/app-icons/store.webp","/app-icons/studio.webp","/app-icons/terminal.webp","/app-icons/viewer.webp","/app-icons/macos/files.webp","/app-icons/windows/files.webp","/app-icons/macos/terminal.webp","/app-icons/windows/terminal.webp","/app-icons/macos/code.webp","/app-icons/windows/code.webp","/app-icons/macos/monitor.webp","/app-icons/windows/monitor.webp","/app-icons/macos/settings.webp","/app-icons/windows/settings.webp","/app-icons/macos/assistant.webp","/app-icons/windows/assistant.webp","/app-icons/macos/store.webp","/app-icons/windows/store.webp","/app-icons/macos/docs.webp","/app-icons/windows/docs.webp","/app-icons/macos/studio.webp","/app-icons/windows/studio.webp","/app-icons/macos/claude.webp","/app-icons/windows/claude.webp","/app-icons/macos/reel.webp","/app-icons/windows/reel.webp","/app-icons/macos/viewer.webp","/app-icons/windows/viewer.webp","/app-icons/macos/create.webp","/app-icons/windows/create.webp","/app-icons/macos/links.webp","/app-icons/windows/links.webp","/brand/official/camoufox.webp","/brand/official/hermes.webp","/brand/official/openclaw.webp","/brand/official/9router.webp","/brand/official/n8n.webp","/brand/official/dokploy.webp","/brand/official/cloudflare.webp","/brand/official/orca.webp","/brand/official/composio.webp","/brand/official/doku.webp"];
self.addEventListener("install", (e) => {
  // Do NOT skipWaiting here, and nothing on the client sends SKIP_WAITING either.
  // The new worker stays in waiting until the browser retires the old one (all
  // tabs closed) or the user reloads, so a deploy never swaps assets mid-session.
  // The update itself is surfaced only in Settings, which reads the release tag.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS).catch(() => {})));
});
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!ASSETS.includes(url.pathname)) return;
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      return hit || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; });
    }),
  );
});
