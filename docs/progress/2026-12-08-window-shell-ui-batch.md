# 2026-12-08 window shell UI batch

Branch `fix/window-shell-ui-batch`, based on `main` at `f10cb3d2`. The batch covers six
user annotations on the live macOS desktop and the review fixes they exposed:

1. feature roots were cards nested inside window bodies (`/devices` and Files);
2. the minimize traffic light did nothing;
3. the Files window was a container inside a container;
4. the floating AOS device switcher had to go;
5. desktop icons showed a colored plate around a shrunken image;
6. desktop widgets and icons could not be dragged to change position.

## Root causes and fixes

- **Minimize:** `.win-frame { display: grid }` in `WindowFrame.svelte` overrode the UA
  `[hidden] { display: none }` rule. Added `.win-frame[hidden] { display: none; }` after the
  frame display rules, with a comment explaining the author-vs-UA precedence trap.
- **Nested feature cards:** the global `section` rule in `styles.css` painted every feature
  root as a second glass panel. `os-chrome.css` now clears background, border, radius,
  shadow and backdrop on `.win-body > section`, and zeroes padding only for
  `.win-body:not(.edge-to-edge) > section:not(.files-shell)`. Non-edge features rely on the
  window body's 1rem inset; edge-to-edge features keep their own root padding.
- **Files edge-to-edge:** `files` joined `EDGE_APPS`, so the Finder shell fills the window
  body and owns its internal scroll. The Finder inset is 10px; the Windows Explorer variant
  now has its own bounded flex column with `.files-main` as the single scroll owner, so the
  command bar and status bar stay pinned for empty and 40-entry directories.
- **AOS switcher:** `AppleDeviceSwitcher.svelte` and its render were removed. Shell and
  theme switching remain in the menu bar, Control Center and Shell Settings. The iPad split
  preview is preserved without the pill: `isPadPreview` is derived from the resolved iOS
  shell plus `resolveAppleDevice(width) === "ipad"` (760 to 1199px), and the Apple
  acceptance harness seeds `override: "ios"` instead of clicking the deleted device button.
- **Icon art:** image-backed OS icons no longer paint the gradient plate; the image fills
  the 3rem art. Brand-backed tiles keep a 22% rounded plate and shadow because the mark is
  a transparent logo on a deliberate brand background. Windows artwork has a wider
  transparent margin, so `app-icon-windows-scale.ts` applies a per-file mark scale derived
  from the measured alpha bbox. Brand tiles never receive that scale.
- **Widget reorder:** the `enabled` array is the persisted order. `moveWidget` is a pure
  clamp/remove/insert helper. Each card has a grip that supports HTML5 drag, Arrow Up and
  Arrow Down, and a live-region announcement. Focus is restored after `tick()` so repeated
  arrow presses keep working. The grip is hidden for a single widget and under coarse
  pointers, and the drop target shows the insertion edge.
- **Desktop icon reorder:** `mso:desktop-icon-order` stores a deduplicated `string[]` of
  app ids through `getShellStorage`. Drag and Shift plus Arrow Left or Right reorder the
  visible grid, persist the full known order (including hidden owner-only slots), restore
  focus after the move, and announce the result. Dropping the first icon on the last now
  reaches the last slot, and dropping on the adjacent icon moves exactly one step. Click
  suppression is limited to the apps involved in the drop. A failed storage write is
  announced as session-only.

## Evidence

- `frontend/svelte/tests/window-shell-regressions.browser.mjs` and its checks cover the
  switcher removal, flat Devices root, edge-to-edge Files, Workflows and Memory root
  padding, minimize and dock restore, icon fill, brand tiles, Windows icon scale, widget
  and icon drag persistence, last-slot reachability, two-step keyboard focus, keyboard
  icon reorder, blocked storage and the single-widget grip.
- `frontend/svelte/tests/window-shell-files-windows.browser.mjs` covers the Windows
  Explorer with an empty directory and 40 entries: shell fill, status bar, command bar,
  one scroll owner and no document overflow.
- `frontend/svelte/tests/first-open-window.browser.mjs` still passes the desktop, phone,
  widget-band and menubar journeys.
- Visual proof from the integration worktree is under
  `/tmp/opencode/mso-ui-fixes/` (desktop, inspector icon, widget grip, Devices, Files,
  Workflows, Memory Graph) and `/tmp/opencode/mso-ui-fixes/desktop-review/` (macOS and
  Windows icon before/after).

## Gates

- `frontend/svelte` `bun run check`: 0 errors, 0 warnings.
- Targeted unit tests: 40 passed (`desktop-icons`, `widget-registry`, `apple-shell`,
  `app-icons-brand`).
- `bun run build`: passed.
- `bun run test:window-shell`: 16 of 16 checks passed, including the new last-slot,
  keyboard, brand, Windows scale and drop-edge cases.
- Windows Files containment: 15 of 15 assertions passed, and the suite fails 9 of 15 on
  the pre-fix build as a negative control.
- `first-open-window`: 26 of 26 checks passed.
- `check-features`, `check-architecture`, `check-docs`, `check-contrast` and
  `check-cycles`: pass within ratchets.

## Limits and residual risk

- Icon reorder is pointer drag or Shift plus Arrow; there is no touch-specific reorder.
  Widget reorder is desktop-only; iOS and Android keep their horizontal row without a grip.
- The iPad form is limited to the 760 to 1199px tablet range. An iOS shell at 1200px or
  wider renders the phone bezel. The Apple harness still reports four pre-existing
  `ipad-scroll-to-end` failures; they reproduce on the old switcher transition and are
  outside this batch.
- Windows icon scale is derived from the shipped WebP alpha boxes and verified in headless
  Chromium, not on a real Windows host. The Explorer 200+ virtualized list and open preview
  pane were not measured.
- The Editor root was intentionally flattened by the shared reset. High contrast relies on
  the window frame border as the feature boundary; the contrast gate still passes both
  modes.
- The full frontend unit suite has two environment-only failures in `cutover-drill.test.ts`
  because this host has no `cargo`/prebuilt Rust binary. They are not caused by this batch.
- Security scanners and remote PR checks were not run because this work was kept local and
  unpushed.
