<script lang="ts">
  let { name, placement, retry }: {
    name: string;
    placement?: "top" | "bottom";
    retry?: () => void;
  } = $props();
</script>

<div class="lazy-progress" data-placement={placement}>
  {#if retry}
    <span role="alert">Could not load {name}. If MSO was just updated, reload the page.</span>
    <button type="button" onclick={retry}>Retry</button>
    <button type="button" onclick={() => location.reload()}>Reload MSO</button>
  {:else}
    <span role="status">Loading {name}…</span>
    <div class="track" role="progressbar" aria-label={`Loading ${name}`}></div>
  {/if}
</div>

<style>
  .lazy-progress {
    display: grid;
    justify-items: center;
    align-content: center;
    min-height: 100%;
    padding: 1rem;
    gap: 0.625rem;
    font-size: 0.875rem;
    font-weight: 500;
    text-align: center;
    overflow-wrap: anywhere;
    color: var(--text);
  }

  .lazy-progress[data-placement] button { white-space: nowrap; }

  .lazy-progress[data-placement] {
    position: fixed;
    z-index: 8000;
    inset-inline: 0;
    margin-inline: auto;
    grid-template-columns: auto minmax(3rem, 1fr);
    align-items: center;
    gap: 1rem;
    padding: 0.625rem 1rem;
    width: min(20rem, 90%);
    min-height: 0;
    background: var(--panel-solid);
    box-shadow: var(--shadow-pop);
    border-radius: var(--shell-radius-ui);
  }

  [data-placement="bottom"] {
    bottom: calc(env(safe-area-inset-bottom) + 0.375rem);
  }

  [data-placement="top"] {
    top: calc(env(safe-area-inset-top) + 0.375rem);
  }

  button {
    min-height: 44px;
  }

  .track {
    width: min(11rem, 100%);
    height: 0.25rem;
    border-radius: 0.125rem;
    background: var(--border);
    overflow: hidden;
  }

  .track::after {
    content: "";
    display: block;
    width: 40%;
    height: 100%;
    border-radius: inherit;
    background: color-mix(in srgb, var(--accent) 70%, var(--text));
    transform: translateX(75%);
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(:root:not([data-reduced-motion="true"])) .track::after {
      animation: sweep 1.1s ease-in-out infinite alternate;
    }
  }

  @keyframes sweep {
    from { transform: translateX(0); }
    to { transform: translateX(150%); }
  }

  @media (forced-colors: active) {
    .track { background: Canvas; outline: 1px solid CanvasText; }
    .track::after { background: Highlight; }
  }
</style>
