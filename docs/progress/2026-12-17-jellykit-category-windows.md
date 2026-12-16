# 2026-12-17: Jellykit per-category directory windows (JK-R1/JK-R2)

## Summary

- Verified live `jellykit.site` headers and real Chromium cross-origin framing behavior:
  `/dev/` and `/embed/` return 404; all 13 official categories and tool pages return 200
  with `X-Frame-Options: SAMEORIGIN` and no CSP frame override; cross-origin `<iframe>`
  from a local origin is blocked (`net::ERR_BLOCKED_BY_RESPONSE`).
- Added a lazy-loaded native MSO feature module (`frontend/svelte/src/lib/jellykit/`)
  sharing one dynamic renderer (`JellykitCategoryApp.svelte`) across `jellykit` (hub +
  deep-linked categories) and dedicated priority windows (`jellykit-pdf`,
  `jellykit-images`, `jellykit-video`, `jellykit-audio`, `jellykit-developer`).
- Curated a validated snapshot (`jellykit-catalog.json`) via the bounded manual dev
  script `scripts/refresh-jellykit-catalog.mjs` covering all 13 official categories
  (701 category memberships, 552 unique validated slugs; `/career/` has 0 official
  `/tools/` entries; `video` = 18 and `audio` = 23 filtered from `/media/` without
  fictitious paths).
- Enforced strict URL allowlisting (`https://jellykit.site` registered paths only),
  zero network requests prior to user click, `noopener noreferrer` + `no-referrer`
  external links, per-window state isolation, keyboard navigation, responsive desktop
  and 390px mobile layouts, and permanent developer credit (`Jellykit by Abhinav Jha`,
  `https://jellykit.site/about/`, `@AbhinavXJ`).
- Added unit tests (`frontend/svelte/tests/jellykit-catalog.test.ts`), real Playwright
  E2E verification (`frontend/svelte/tests/jellykit-category.browser.mjs`), and
  reference documentation (`docs/JELLYKIT-EMBED.md`).
