<script lang="ts">
  // The iOS home indicator: a real button (click and keyboard go home) that also owns the
  // swipe gestures through the pointer handlers the parent passes in. Used under the dock on
  // the Home Screen and in the footer of an open app sheet.
  let {
    sheet = false,
    isPad = false,
    dragging = false,
    onHome,
    onPointerStart,
    onPointerMove,
    onPointerEnd,
    onPointerCancel,
  }: {
    sheet?: boolean;
    isPad?: boolean;
    dragging?: boolean;
    onHome: () => void;
    onPointerStart: (event: PointerEvent) => void;
    onPointerMove: (event: PointerEvent) => void;
    onPointerEnd: (event: PointerEvent) => void;
    onPointerCancel: (event: PointerEvent) => void;
  } = $props();
</script>

<button
  type="button"
  class="ios-home-indicator"
  class:is-sheet-indicator={sheet}
  class:is-dragging={dragging}
  aria-label="Home. Swipe up for Home, hold for app switcher, swipe left or right to change app"
  onclick={onHome}
  onpointerdown={onPointerStart}
  onpointermove={onPointerMove}
  onpointerup={onPointerEnd}
  onpointercancel={onPointerCancel}
>
  <span class="ios-home-pill" class:is-sheet-pill={sheet} class:is-pad={isPad} aria-hidden="true"></span>
</button>

<style>
  .ios-home-indicator {
    pointer-events: auto;
    display: grid;
    place-items: center;
    min-height: 44px;
    min-width: 148px;
    padding: 4px 8px;
    background: transparent;
    border: 0;
    border-radius: 999px;
    /* The pill owns its own gesture: no page scroll steals the vertical swipe. */
    touch-action: none;
  }

  .ios-home-pill {
    width: 138px;
    height: 5px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.72);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    transition: opacity 140ms ease, transform 140ms ease;
  }

  .ios-home-indicator.is-dragging .ios-home-pill {
    transform: scaleY(1.4);
    opacity: 0.9;
  }

  .ios-home-pill.is-pad {
    width: 200px;
  }

  .ios-home-pill.is-sheet-pill {
    background: color-mix(in srgb, var(--label, var(--text)) 36%, transparent);
    box-shadow: none;
  }

  /* Real phone: iOS draws its own white home bar inside the bottom safe area, so the
     button collapses to a gesture strip and the fake grey pill disappears. */
  :global(.ios-dock-wrap.is-fluid) .ios-home-indicator,
  :global(.ios-sheet-footer.is-fluid) .ios-home-indicator {
    min-height: 16px;
    height: 16px;
    padding: 0;
  }

  :global(.ios-dock-wrap.is-fluid) .ios-home-pill,
  :global(.ios-sheet-footer.is-fluid) .ios-home-pill {
    opacity: 0;
  }

  .ios-home-indicator:active .ios-home-pill {
    transform: scaleX(0.94);
  }

  :global(:root[data-reduced-motion="true"]) .ios-home-pill {
    animation: none;
    transition: none;
  }

  :global(:root[data-reduced-motion="true"]) .ios-home-indicator.is-dragging .ios-home-pill {
    transform: none;
  }
</style>
