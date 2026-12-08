# 2026-12-08 Desktop shell review fixes

Branch `fix/window-shell-desktop-review`, based on `9cb2b92a` (`main` was `f10cb3d2`).
Local commit only. Not pushed and no PR opened, per the task brief.

## Fixed

1. **Icon downward reorder reached only the second-to-last slot.**
   `moveDesktopIcon` now reads the target index from the original order before removing the
   source, then inserts into that slot. Dragging the first icon onto the last lands in the
   last slot; dragging onto the immediate next icon swaps them. This matches `moveWidget`.
2. **Widget keyboard focus dropped after one move.**
   `WidgetCard` binds the grip, awaits `tick()` after `onReorder`, and refocuses the same
   grip. Two ArrowDown presses move two slots and leave focus on that card.
3. **Brand-backed desktop icons were hard squares.**
   Icon art now has a third kind, `brand`, when both an image and a `brandBg` plate exist.
   Brand tiles keep the 22% radius and shadow used by `AppSquircleIcon`; OS image art stays
   flat and transparent.
4. **Windows glyphs stayed small inside the same 48px art.**
   `WINDOWS_MARK_SCALE` in `app-icon-windows-scale.ts` stores a per-file scale derived from
   the measured alpha bbox (`95 / bbox%`, so the visible width fills about 95% of the art).
   `resolveAppIcon` exposes it as `markScale` only for Windows OS icons, and the desktop
   image applies `transform: scale(...)`. Brand tiles keep `brandScale` instead.
5. **Desktop icons had no keyboard reorder path.**
   Shift plus ArrowLeft/ArrowRight moves the focused icon one visible slot, persists the
   full order, announces the position in a hidden `role=status` region, and restores focus
   after `tick()`. Boundaries announce `Already first.` / `Already last.`. Alt is not used
   because Alt plus Left is browser Back.
6. **Drop click suppression was global and skipped no-op drops.**
   A short-lived set now suppresses only the dragged and drop-target apps, and it is set on
   every drop, including a no-op. The next pointerdown or keydown clears it.
7. **Storage failure and dead widget grip.**
   A blocked icon-order write announces `Order saved for this session only.` and the hidden
   hint stops claiming the order is saved. A widget with fewer than two cards shows no grip,
   boundary keys announce the clamp, and coarse pointers hide the sub-44px grip.
8. **Optional widget drop edge.**
   The hovered widget card marks `data-drop-edge="before" | "after"` from the source and
   hovered indices, and CSS draws an inset line on that edge. Drag and persistence semantics
   are unchanged.

## Verification

- `cd frontend/svelte && bun run check` passed with 0 errors and 0 warnings.
- `node --experimental-strip-types --test tests/desktop-icons.test.ts tests/widget-registry.test.ts tests/app-icons-brand.test.ts`
  passed 35/35.
- The full Svelte unit suite passed 759/761. The two failures are
  `tests/cutover-drill.test.ts`, which spawns `cargo`; this host has no Rust toolchain.
- `cd frontend/svelte && bun run build` passed.
- `cd frontend/svelte && bun run test:window-shell` passed all 16 checks, including the new
  brand plate, Windows scale, last-slot drag, drop edge, two-step widget keyboard focus,
  icon keyboard reorder with blocked storage, and single-widget grip checks.
- `cd frontend/svelte && node tests/first-open-window.browser.mjs` passed every desktop,
  phone and menubar case.
- `node scripts/check-architecture.mjs`, `node scripts/check-features.mjs` and
  `node scripts/check-cycles.mjs` passed.

Screenshots: `/tmp/opencode/mso-ui-fixes/desktop-review/` has before/after macOS and Windows
desktop and icon-area captures.

## Limits

- The coarse-pointer grip rule is exercised by Svelte/CSS checks, not by a touch-emulated
  browser journey.
- The Windows glyph proof uses the synthetic owner fixture and Chromium at 1280x800; it was
  not exercised on a real Windows host.
- `cargo` is absent on this host, so the unrelated cutover drill tests cannot pass here.
