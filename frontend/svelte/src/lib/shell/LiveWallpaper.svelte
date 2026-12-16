<script lang="ts">
  import type { LiveWallpaperId } from "../settings/live-wallpaper-prefs.ts";

  let { choice, enabled }: { choice: LiveWallpaperId | null; enabled: boolean } = $props();

  let hidden = $state(typeof document !== "undefined" && document.hidden);
</script>

<svelte:document onvisibilitychange={() => { hidden = document.hidden; }} />

{#if enabled && (choice === "drift" || choice === "starfield")}
  <div class={["live-wallpaper", choice]} class:paused={hidden} data-live-wallpaper={choice} aria-hidden="true">
    <span class="near"></span>
    <span class="far"></span>
  </div>
{/if}

<style>
  .live-wallpaper {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .live-wallpaper span {
    position: absolute;
    inset: -12%;
    animation: none;
  }

  .paused { --wallpaper-play-state: paused; }

  .drift {
    background: linear-gradient(145deg, rgb(13 21 42 / 65%), rgb(11 15 29 / 82%));
  }

  .drift .near {
    background:
      radial-gradient(ellipse at 24% 28%, rgb(90 96 193 / 64%), transparent 38%),
      radial-gradient(ellipse at 72% 70%, rgb(20 136 155 / 55%), transparent 39%);
  }

  .drift .far {
    background: radial-gradient(ellipse at 69% 21%, color-mix(in srgb, var(--accent) 38%, transparent), transparent 38%);
  }

  .starfield {
    background: radial-gradient(ellipse at 52% 86%, #1c2846, #0b1020 68%);
  }

  .starfield .near {
    background:
      radial-gradient(circle at 13px 19px, rgb(255 255 255 / 82%) 0 1px, transparent 1.8px),
      radial-gradient(circle at 59px 47px, rgb(154 188 246 / 64%) 0 0.8px, transparent 1.5px);
    background-size: 177px 133px, 293px 173px;
  }

  .starfield .far {
    background:
      radial-gradient(circle at 31px 11px, rgb(195 208 240 / 54%) 0 0.7px, transparent 1.5px),
      radial-gradient(circle at 47px 84px, rgb(173 190 232 / 46%) 0 0.6px, transparent 1.4px);
    background-size: 111px 127px, 183px 211px;
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(:root:not([data-reduced-motion="true"])) .near {
      animation: drift 36s ease-in-out infinite alternate var(--wallpaper-play-state, running);
    }
    :global(:root:not([data-reduced-motion="true"])) .far {
      animation: drift 52s ease-in-out infinite alternate-reverse var(--wallpaper-play-state, running);
    }
    :global(:root:not([data-reduced-motion="true"])) .starfield .near {
      animation: stars 70s linear infinite alternate var(--wallpaper-play-state, running);
    }
    :global(:root:not([data-reduced-motion="true"])) .starfield .far {
      animation: stars 110s linear infinite alternate-reverse var(--wallpaper-play-state, running);
    }
  }

  @keyframes drift {
    from { transform: translate3d(-5%, 1%, 0); }
    to { transform: translate3d(6%, -4%, 0) scale(1.08); }
  }

  @keyframes stars {
    from { transform: translate3d(-5%, -4%, 0); }
    to { transform: translate3d(5%, 4%, 0); }
  }
</style>
