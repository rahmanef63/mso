# Jellykit per-category directory in MSO

> **Current reference.** Describes the native MSO Jellykit category directory
> (`frontend/svelte/src/lib/jellykit/`), verified embedding constraints, and the
> switchover path if an official embed mode is published later.

## 1. Attribution

- **Product & developer:** Jellykit by Abhinav Jha
- **Official about page:** `https://jellykit.site/about/`
- **Developer handle:** `@AbhinavXJ` (`https://x.com/AbhinavXJ`)

Every Jellykit category window and the Jellykit Tools hub permanently displays this
attribution with direct external links (`target="_blank"`, `rel="noopener noreferrer"`,
`referrerpolicy="no-referrer"`).

## 2. Verified embedding boundaries (`X-Frame-Options: SAMEORIGIN`)

Independent HTTP and real Chromium browser checks (December 2026) confirmed:

- `https://jellykit.site/dev/` and `https://jellykit.site/embed/` return `404` with
  `X-Frame-Options: SAMEORIGIN`.
- All 13 official category endpoints (`/pdf/`, `/images/`, `/media/`, `/developer/`,
  `/data/`, `/text/`, `/design/`, `/files/`, `/utilities/`, `/business/`, `/career/`,
  `/social/`, `/security/`) and tool routes (`/tools/pdf-merge/`, `/tools/image-compress/`,
  `/tools/video-trim/`, `/tools/json-formatter/`) return `200` with
  `X-Frame-Options: SAMEORIGIN` and no `Content-Security-Policy` frame override.
- Loading `https://jellykit.site/tools/pdf-merge/` inside an `<iframe>` from a local
  origin (`http://127.0.0.1:<port>`) fails in Chromium with
  `Refused to display 'https://jellykit.site/' in a frame because it set 'X-Frame-Options' to 'sameorigin'`
  (`net::ERR_BLOCKED_BY_RESPONSE`).
- `rust-shell/desktop-tauri/src/main.rs` currently exposes only the main cockpit window
  with the MSO bridge and has no isolated non-privileged external webview API.

MSO therefore **does not** render blank iframes, proxy third-party HTML, strip
`X-Frame-Options`, inject remote CSS/JS, copy Jellykit assets/code, or relax MSO's CSP.

## 3. Native MSO directory architecture

- **Single lazy renderer:** `frontend/svelte/src/lib/jellykit/JellykitCategoryApp.svelte`
  serves `jellykit` (hub / dynamic category window) and five dedicated priority category
  windows (`jellykit-pdf`, `jellykit-images`, `jellykit-video`, `jellykit-audio`,
  `jellykit-developer`).
- **No Dock flooding:** None of the `jellykit*` app IDs are added to `PINNED_DOCK_APPS`.
  All priority windows appear in Launchpad, Start Menu, and Command Palette (`Ctrl/Cmd+K`),
  and all remaining official categories are searchable directly in Command Palette and
  the `Jellykit Tools` hub.
- **Media subsets without fake paths:** `Video Tools` (`jellykit-video`) and `Audio Tools`
  (`jellykit-audio`) filter official `/media/` tools and link to `https://jellykit.site/media/`.
  No fictitious `/video/` or `/audio/` paths are generated.
- **Curated snapshot & manual refresh:** `frontend/svelte/src/lib/jellykit/jellykit-catalog.json`
  stores only minimal metadata (slug, short label, category membership) extracted from
  `main a[href^="/tools/"]` across the 13 official category pages. Refresh manually with:
  ```bash
  node scripts/refresh-jellykit-catalog.mjs
  ```
  The script is strictly bounded to the 13 category URLs, never crawls individual
  `/tools/*` pages, and never runs on startup, build, or routine tests.
- **Zero unsolicited requests & strict URL allowlist:** `jellykit-urls.ts` accepts only
  `https://jellykit.site/tools/<registered-slug>/`, `https://jellykit.site/<official-category>/`,
  `https://jellykit.site/about/`, and `https://x.com/AbhinavXJ`. Arbitrary URLs,
  traversal, queries, fragments, HTTP downgrades, and unregistered slugs are rejected.
  Zero requests go to `jellykit.site` until the user explicitly clicks an external link.
- **Isolated per-window state:** Search queries, active category, and selected tool slug
  live in `window-feature-state.ts` keyed by `winId`, so concurrent windows (for example
  `PDF Tools` and `Image Tools`) stay completely independent. Zero ArtCraft CLI spawns are
  triggered.

## 4. Switching to an official embed endpoint later

If Jellykit later publishes an official, documented embed endpoint with explicit framing
permission (for example `Content-Security-Policy: frame-ancestors` or a dedicated
sidebar-less embed URL):

1. Verify the official endpoint's HTTP status, `X-Frame-Options` / `CSP frame-ancestors`,
   and real cross-origin rendering in Chromium without stripping headers or injecting scripts.
2. Add an explicit allowlisted embed URL builder in `jellykit-urls.ts` gated to the
   documented official embed path only (keeping `sandbox`, `referrerpolicy="no-referrer"`,
   and MSO's existing CSP intact).
3. Keep the native per-category directory and external-open fallback intact when framing
   is unavailable or declined, and preserve the permanent developer attribution bar.
