<script lang="ts">
  import { markPath, providerBrand } from "./provider-brand.ts";

  let {
    providerId,
    label = "",
    size = "md",
  }: { providerId: string; label?: string; size?: "sm" | "md" | "lg" } = $props();

  let brand = $derived(providerBrand(providerId, label));
  let path = $derived(markPath(brand.mark));
</script>

<span
  class="int-logo"
  data-size={size}
  data-provider={brand.id}
  style={`--brand:${brand.colour}`}
  role="img"
  aria-label={`${brand.label} logo`}
>
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d={path} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
  <span class="int-logo-mono" aria-hidden="true">{brand.monogram}</span>
</span>

<style>
  .int-logo {
    display: inline-grid;
    grid-template-areas: "mark";
    place-items: center;
    flex: 0 0 auto;
    border-radius: 0.75rem;
    background: color-mix(in srgb, var(--brand) 14%, var(--panel));
    border: 1px solid color-mix(in srgb, var(--brand) 38%, transparent);
    color: var(--brand);
    position: relative;
    overflow: hidden;
  }
  .int-logo[data-size="sm"] { width: 1.75rem; height: 1.75rem; border-radius: 0.5rem; }
  .int-logo[data-size="md"] { width: 2.5rem; height: 2.5rem; }
  .int-logo[data-size="lg"] { width: 3rem; height: 3rem; border-radius: 0.875rem; }
  svg { grid-area: mark; width: 62%; height: 62%; }
  .int-logo-mono {
    grid-area: mark;
    position: absolute;
    bottom: 0.0625rem;
    right: 0.1875rem;
    font-size: 0.5rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: color-mix(in srgb, var(--brand) 70%, var(--muted));
    opacity: 0.9;
  }
  .int-logo[data-size="sm"] .int-logo-mono { display: none; }
</style>
