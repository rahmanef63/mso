# 2026-12-02: restore the iOS shell gesture model in Svelte

## What was wrong

The v1 shell owned mobile navigation gestures in
`frontend/slices/appshell/components/home-indicator.tsx`:

| Gesture | v1 action |
|---|---|
| swipe up (quick) | home |
| swipe up and hold | app switcher |
| swipe left / right | previous / next app |
| swipe down from the top edge | notification / Control Center |

That file was deleted with the Next.js cutover. The Svelte shell (`frontend/svelte/src/lib/shell/IosHomeScreen.svelte`)
still rendered `ios-home-indicator`, but the only behaviour left was `onclick={goHome}`:

```sh
grep -cE "pointerdown|pointermove|swipe" frontend/svelte/src/lib/shell/IosHomeScreen.svelte   # 0
```

So on a phone the pill went home and nothing else worked, and the top-edge pull was gone.

## Change

One Pointer Events path handles touch, pen and mouse (`pointerdown` -> `pointermove` ->
`pointerup`/`pointercancel`), with `setPointerCapture` claimed only once the gesture picks an
axis. Direction and threshold arithmetic is a pure module, `frontend/svelte/src/lib/shell/ios-gestures.ts`:

- `swipeThresholds(width, height)` derives the up / down / horizontal distances from the viewport
  and clamps them to thumb-reachable bounds.
- `classifySwipe()` maps one sample to `home | app-switcher | previous-window | next-window |
  control-center`, or `null`.
- `createSwipeTracker()` re-anchors on movement past `HOLD_TOLERANCE_PX`, so a resting release
  after the swipe up is what turns "home" into "app switcher".
- `gestureIntent()` decides which axis a gesture has committed to.
- `cycleWindowId()` walks the open-window order in both directions and wraps.

Surfaces and what they own:

| Surface | Owns | `touch-action` |
|---|---|---|
| `.ios-status-bar` | vertical pull down only, with `fromTopEdge: true` | `pan-x` |
| `.ios-home-indicator` (dock and sheet) | vertical swipe plus horizontal cycling | `none` |
| app sheet stage | horizontal cycling only, so vertical page scroll is never stolen | browser default |

A surface releases the pointer the first time the gesture commits to an axis it does not own, so
scrolling is never swallowed. `pointercancel` always resets the tracker, and `pointerup` /
`pointercancel` finish a gesture on `window` so a mouse that leaves the surface cannot strand one.

The home indicator stays a real `<button type="button">` with `onclick` intact for keyboard and
assistive tech. A completed swipe records a timestamp so the synthetic click the browser emits
right after it does not run the action twice.

Reduced motion: `prefersReducedMotion()` reads `(prefers-reduced-motion: reduce)` and
`data-reduced-motion`, and the pill's drag lift is skipped and neutralised in CSS when set.

App switcher uses the existing `MissionControl` surface: `IosHomeScreen` gained an optional
`onOpenAppSwitcher` prop, which `WorkspaceRoot.svelte` wires to the same `missionOpen` toggle the
macOS and Windows chrome already use.

## Verification

```sh
cd frontend/svelte
bun run check                      # svelte-check: 0 errors, 0 warnings
node --experimental-strip-types --test tests/ios-gestures.test.ts   # 8 pass
bun run build                      # static build ok
cd ../.. && node scripts/check-features.mjs && node scripts/check-architecture.mjs
node scripts/gen-changelog.mjs --check
```

The full `frontend/svelte/tests/*.test.ts` suite reports 537 pass and 2 fail, both
`scripts/cutover-drill.mjs` (`spawnSync cargo ENOENT`): no Rust toolchain on this host, unrelated
to this change.

## Limits

- Gesture routes were not exercised on a physical iPhone or in the browser matrix here; the
  component assertions cover wiring, and the arithmetic is unit tested. Real-device feel
  (threshold tuning, scroll arbitration on iOS Safari) still needs a device pass.
- Swipe left/right cycles windows in creation order, not a separate app-switcher stack, so
  "previous / next app" means the previous / next open window.
- Swipe down opens the Control Center surface, which is where this build's notification-style
  quick settings live. There is no separate Notification Center panel to route to.
