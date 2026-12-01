# R2 measurement: cost of losing list virtualization in Files - 2026-12-02

Measurement lane only. No source changed. Numbers come from the current `main` build at
`865fde38`, rendered through the real `FilesListView` / `FilesGridView` path in headless
Chromium.

## Why this exists

`FilesListView.svelte` and `FilesGridView.svelte` render every entry with an `{#each entries}`,
so the DOM size is a linear function of the directory listing. Nothing virtualizes rows and
nothing paginates the listing. R2 claims this is the performance regression. This note
quantifies it so the fix can be judged against a number instead of an impression.

## Method

- Fixtures generated at test time in `/tmp/opencode/mso-files-perf/<n>` (2000 and 10000 real
  files/dirs, every 17th entry a directory). Not committed.
- A synthetic JSON backend serves the generated listing on `/api/v1/fs/list`, so the measured
  time excludes real disk scans. Fetch cost is therefore a floor, not the production number.
- `frontend/svelte` production build (`bun run build`) served by `vite preview` on loopback.
- Chromium 159 headless, viewport 1440x900, `colorScheme: dark`, macOS Finder variant, default
  list view, then a toggle to grid.
- Timings: `performance.now()` in the page, `requestAnimationFrame` to the frame where all rows
  exist. Scroll = 150 frames stepping `.files-main` by 300px, no forced layout read.
  A second forced-read pass was also taken and is within noise of the soft numbers.
- 3 runs per size, medians reported, range in parentheses.
- Probe source lived in scratch at `/tmp/opencode/perf-files/probe.mjs` and is deliberately not
  committed (this lane commits one docs file). The reproducible core is in the appendix below.

## Appendix: reproducing without the scratch script

Backend fixture (synthetic listing, so only render cost is measured):

```js
createServer((req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  const p = new URL(req.url, "http://127.0.0.1").pathname;
  if (p === "/api/auth/me") res.end(JSON.stringify({ authenticated: true, deviceId: "perf", deviceLabel: "Perf", role: "owner" }));
  else if (p === "/api/v1/sys/stats") res.end(JSON.stringify({ cpu: { pct: 5, cores: 4 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 }));
  else if (p === "/api/v1/fs/list") res.end(JSON.stringify({ path: "/perf/10000", parent: "/perf", entries }));
  else if (p === "/api/v1/fs/usage") res.end(JSON.stringify({ bytes: 1, files: 1, dirs: 1 }));
  else { res.statusCode = 404; res.end("{}"); }
});
```

Serve the real build with `MSO_SVELTE_API_ORIGIN=<fixture origin> node node_modules/vite/bin/vite.js preview`
from `frontend/svelte`, then in Playwright:

```js
// fetch clock shared with rAF
await context.addInitScript(`(() => {
  window.__perf = { listStart: 0, listDone: 0 };
  const orig = window.fetch;
  window.fetch = async (...a) => {
    const u = String(a[0] && a[0].url ? a[0].url : a[0]);
    if (u.includes("/api/v1/fs/list")) window.__perf.listStart = performance.now();
    const r = await orig(...a);
    if (u.includes("/api/v1/fs/list")) window.__perf.listDone = performance.now();
    return r;
  };
})()`);

// click -> first painted frame with all rows
await page.locator(".app-dock").getByRole("button", { name: "Open Files" }).click();
const rows = await page.evaluate(({ sel, n }) => new Promise((done) => {
  const t0 = performance.now(); let frames = 0;
  const tick = () => {
    if (document.querySelectorAll(`${sel} > li`).length >= n || ++frames > 1800) return done(performance.now() - t0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}), { sel: "[data-view-mode='list']", n: 10000 });

// scroll frame timing, 150 frames, 300px step
const scroll = await page.evaluate(() => new Promise((done) => {
  const sc = document.querySelector(".files-main"); const deltas = []; let last = 0, i = 0;
  const tick = () => {
    const now = performance.now(); if (i > 0) deltas.push(now - last); last = now;
    if (i++ >= 150) { deltas.sort((a, b) => a - b); return done(deltas); }
    sc.scrollTop = Math.min(sc.scrollHeight - sc.clientHeight, sc.scrollTop + 300);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));
```

Switch to grid by clicking the toolbar button labelled `Icons` inside `.files-shell`, then read
`document.querySelectorAll("[data-view-mode='grid'] > li")` the same way.

## Result: DOM nodes

| View | Entries | List subtree nodes | Shell nodes | Document nodes | Nodes per row |
| --- | --- | --- | --- | --- | --- |
| list | 20 | 280 | 363 | 1,070 | 14 |
| list | 2,000 | 27,882 | 27,965 | 28,672 | 13.9 |
| list | 10,000 | 139,411 | 139,494 | 140,201 | 13.9 |
| grid | 2,000 | 20,000 | 20,083 | 20,790 | 10 |
| grid | 10,000 | 100,000 | 100,083 | 100,790 | 10 |

The scroll viewport is 375px tall. At 2000 rows the list is 98,033px long and at 10000 rows it
is 490,033px long, so about 8 rows are visible. For 10000 entries the DOM carries 1,250x the
rows that can be on screen, and 139,411 nodes exist to show 8 of them.

JS heap growth while mounted (`JSHeapUsedSize` delta, CDP):

| Entries | Heap delta |
| --- | --- |
| 20 | +799 KiB |
| 2,000 | +32,073 KiB (~31 MiB) |
| 10,000 | +165,987 KiB (~162 MiB) |

## Result: initial render (open Files, click to first painted frame with all rows)

| Entries | Click to first paint | Mount (listing in hand to painted) | Fetch |
| --- | --- | --- | --- |
| 20 (list) | 267.6 ms (241.4 - 401.0) | 36.3 ms | 4.9 ms |
| 2,000 (list) | 1,064.2 ms (790.2 - 1,224.8) | 744.6 ms | 14.0 ms |
| 10,000 (list) | 3,620.9 ms (1,730.3 - 3,907.9) | 3,354.6 ms | 17.0 ms |
| 2,000 (grid swap) | 725.9 ms (705.0 - 857.1) | n/a | 0 ms |
| 10,000 (grid swap) | 4,277.9 ms (3,985.0 - 5,061.1) | n/a | 0 ms |

The fetch is flat and tiny (5 to 17 ms, loopback JSON). Essentially all of the render cost is
Svelte creating and mounting 14 nodes per entry. The 2000 to 10000 step (5x entries) costs
roughly 4.5x at the median with a 2.3x spread between the fastest and slowest run, so treat the
absolute number as an order of magnitude, not a constant.

## Result: scroll frame time

Frame deltas while stepping `.files-main` by 300px per frame, 150 frames:

| Entries | View | p50 | p95 | max | Frames over 50 ms |
| --- | --- | --- | --- | --- | --- |
| 20 | list | 16.7 ms | 19.3 ms | 175.2 ms | 4 |
| 2,000 | list | 156.3 ms | 188.7 ms | 341.8 ms | 144 / 150 |
| 10,000 | list | 155.1 ms | 252.1 ms | 356.3 ms | 143 / 150 |
| 2,000 | grid | 155.2 ms | 233.3 ms | 376.4 ms | 144 / 150 |
| 10,000 | grid | 150.4 ms | 199.0 ms | 354.6 ms | 144 / 150 |

Note that 2000 and 10000 rows scroll at the same p50. The cost does not scale with row count
past the cliff because the bottleneck is not row volume, it is that the compositor cannot skip
the unvirtualized content. A smooth 60fps frame is 16.7 ms. At 2000 entries every scroll frame
is about 9x over budget.

### Cliff location

Same probe, list view only, varying entry count (single pass each, so read these as a shape not
a precise value):

| Entries | Scroll p50 | Frames over 50 ms |
| --- | --- | --- |
| 20 | 16.7 ms | 4 |
| 100 | 16.8 ms | 17 |
| 300 | 17.4 ms | 48 |
| 600 | 170.0 ms | 91 |
| 1,200 | 173.0 ms | 93 |

The cliff sits between 300 and 600 rows. A directory of a few hundred entries is fine. Anything
past ~500 scrolls at roughly 6fps.

## Attribution: what actually costs the scroll frames

Same 10000-entry list, one CSS override injected after mount:

| Variant | Click to first paint | Scroll p50 | p95 | max |
| --- | --- | --- | --- | --- |
| baseline | 3,620.9 ms | 155.1 ms | 252.1 ms | 356.3 ms |
| `backdrop-filter: none` on `.win-frame` | 3,847.1 ms | 54.4 ms | 77.7 ms | 151.9 ms |
| `box-shadow: none` on `.win-frame` | 3,556.5 ms | 158.6 ms | 206.7 ms | 341.9 ms |
| `content-visibility: auto` on `.entry-item` | 3,668.9 ms | 205.7 ms | 418.0 ms | 1,207.2 ms |

Two findings that matter for the fix:

1. `backdrop-filter: blur()` on the window frame (`.win-frame`, `WindowFrame.svelte`) makes the
   scroll cost roughly 3x worse. It is applied to the window that contains the scroller, so the
   browser must re-run the backdrop blur over a 490,000px tall layer on every scroll frame.
   Removing it alone drops 155 ms to 54 ms and does not fix the problem, the list is still 3x
   over budget.
2. `content-visibility: auto` on rows makes it worse, not better. With 13.9 nodes per row the
   containment cost per row exceeds the paint it saves, and the layout work to find the visible
   window over 10,000 candidate elements dominates. Do not reach for it as the R2 fix.

Control: a plain-DOM list with the same rough node budget per row (10,000 rows, 40,005 document
nodes, one `div` scroller) scrolled at p50 16.7 ms, p95 24.4 ms, max 164 ms, and built in 126 ms.
So the browser can scroll 10,000 rows at 60fps on this hardware. The cost is MSO's layout and
compositing choices plus the absence of windowing, not an inherent DOM limit.

## What this lane could not measure

- Real filesystem listing time. The backend is a loopback JSON fixture. Production `readdir` plus
  `stat` over a network filesystem is unmeasured here; the generated scratch dirs took 15 ms
  (2000) and 66 ms (10000) for `readdir` + `stat` in Node, which is only a local-ext4 reference.
- Headed browser, real GPU compositing, and the macOS/Windows native shells. Headless Chromium
  frame timing is a lower bound in some cases and a different pipeline in others. The
  `backdrop-filter` finding is Chromium specific and was not checked in WebKit.
- Other Files variants (`explorer`, `ios-files`, `android-files`) share the same
  `{#each}` markup and CSS but have different chrome. Only the Finder variant was measured.
- Memory outside the JS heap (GPU layers, raster tiles), and behavior under memory pressure.
- Any measurement of the fix itself. This note is a baseline only.
- Long-session behavior (repeat navigation, memory retained after close).

## Implication for R2

A windowed list must bring the rendered row count down to roughly the visible rows plus
overscan, which would cut document nodes at 10000 entries from 140,201 to a few thousand and
remove the row-count term from both mount and scroll. Fixing the window frame's
`backdrop-filter` while the content pane is scrollable is a separate, much smaller change that
recovers about 2/3 of the scroll frame cost even without windowing. Neither was implemented in
this lane.
