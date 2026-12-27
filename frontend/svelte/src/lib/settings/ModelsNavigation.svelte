<script lang="ts">
  import { onMount } from "svelte";

  // These destinations belong to the same form. Scrolling never resets its draft.
  const destinations = [
    { id: "ai-provider-select", label: "Active", icon: "gear" },
    { id: "ai-model-search", label: "Catalog", icon: "list" },
    { id: "custom-prov-name", label: "Endpoint", icon: "cloud" },
    { id: "ai-token-saver", label: "Output", icon: "sliders" },
  ] as const;
  let bar: HTMLElement;
  let current = $state<string>(destinations[0].id);

  function target(id: string) {
    return bar.parentElement?.querySelector<HTMLElement>("#" + id);
  }

  function jump(id: string, focusSearch = false) {
    const field = target(id);
    const pane = field?.closest(".ios-detail-pane");
    const card = field?.closest(".settings-card");
    if (!field || !pane || !card) return;
    const offset = card.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    pane.scrollTop = id === destinations[0].id ? 0 : pane.scrollTop + offset - 12;
    if (focusSearch) field.focus({ preventScroll: true });
  }

  onMount(() => {
    const pane = bar.parentElement?.querySelector(".ios-detail-pane");
    if (!pane) return;
    function sync() {
      if (!pane) return;
      const top = pane.getBoundingClientRect().top + 14;
      const last = pane.scrollHeight > pane.clientHeight && pane.scrollHeight - pane.scrollTop <= pane.clientHeight + 1;
      let next: string = destinations[0].id;
      for (const { id } of destinations) {
        const card = target(id)?.closest(".settings-card");
        if (card && (last || card.getBoundingClientRect().top <= top)) next = id;
      }
      current = next;
    }
    pane.addEventListener("scroll", sync, { passive: true });
    return () => pane.removeEventListener("scroll", sync);
  });
</script>

<div bind:this={bar} class="model-tools">
  <nav aria-label="AI Models sections">
    {#each destinations as dest (dest.id)}
      <button type="button" aria-label={dest.label} title={dest.label}
        aria-current={current === dest.id ? "location" : undefined} onclick={() => jump(dest.id)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href={"#g-" + dest.icon} /></svg>
        <span>{dest.label}</span>
      </button>
    {/each}
    <button type="button" aria-label="Find a model" title="Find a model" onclick={() => jump("ai-model-search", true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
    </button>
  </nav>
</div>

<style>
  .model-tools {
    position: absolute;
    inset: 0 0 auto var(--touch-rail);
    display: none;
    justify-content: center;
    height: var(--touch-target);
    container: model-tools / inline-size;
    pointer-events: none;
  }
  :global(.ios-settings-wrap:has(.ai-models-section .settings-card)) > .model-tools {
    display: flex;
  }
  nav {
    display: flex;
    pointer-events: auto;
    border-radius: 999px;
    background: linear-gradient(var(--fill), var(--card));
    box-shadow: 0 0 0 1px var(--border), 0 2px 7px var(--fill);
    padding: 0;
    margin-inline-end: 32px;
  }
  nav button {
    display: grid;
    position: relative;
    isolation: isolate;
    place-content: center;
    height: var(--touch-target);
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0;
    background: transparent;
    border: none;
    border-radius: 999px;
    font-size: calc(.9375rem * var(--text-zoom, 1));
    font-weight: 510;
    line-height: 1.33333;
    letter-spacing: -.01533em;
    color: var(--label);
  }
  button[aria-current] { font-weight: 700; color: var(--feature-action); }
  button:is([aria-current], :active)::before {
    content: "";
    position: absolute;
    inset: 4px;
    background: var(--fill);
    z-index: -1;
    border-radius: inherit;
  }
  svg { width: 20px; height: 20px; }
  span { display: none; }
  @container model-tools (width >= 43rem) {
    nav { width: 491px; margin: 0; padding-inline: 4px; }
    nav button:not(:last-child) { flex: 1; }
    button:not(:last-child) svg { display: none; }
    span { display: block; }
  }
  @container model-tools (width < 26rem) {
    button:nth-child(2) { display: none; }
  }
  @container model-tools (width < 23rem) {
    button:nth-child(4) { display: none; }
  }
  @container model-tools (width < 20.5rem) {
    button:first-child { display: none; }
  }
</style>
