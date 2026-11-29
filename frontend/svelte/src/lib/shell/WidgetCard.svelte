<script lang="ts">
  import "./WidgetCard.css";
  import { readWidget, widgetTitle } from "./widget-data.ts";
  import type { SysStats } from "../host-api.ts";
  import type { WidgetId, WidgetSize } from "./widget-registry.ts";

  // One card on the wallpaper layer. It owns no data of its own: the desktop fetches
  // /api/v1/sys/stats once and passes it down, so five widgets do not mean five polls.
  let {
    id,
    size = "m",
    stats = null,
    onRemove,
    onResize,
  }: {
    id: WidgetId;
    size?: WidgetSize;
    stats?: SysStats | null;
    onRemove?: (id: WidgetId) => void;
    onResize?: (id: WidgetId, size: WidgetSize) => void;
  } = $props();

  let title = $derived(widgetTitle(id));
  let reading = $derived(readWidget(id, stats));
  // A widget with no data yet shows its title and an empty body, not a fake zero.
  let hasMeter = $derived(reading?.pct !== null && reading?.pct !== undefined);
</script>

<article
  class="widget-card"
  data-size={size}
  data-widget={id}
  data-has-data={reading ? "true" : "false"}
  aria-label={title}
>
  <header class="widget-head">
    <h3 class="widget-title">{title}</h3>
    {#if onResize}
      <div class="widget-actions">
        {#each ["s", "m", "l"] as const as option (option)}
          <button
            type="button"
            class="widget-size"
            aria-pressed={size === option}
            aria-label={`${title}: ${option === "s" ? "small" : option === "m" ? "medium" : "large"}`}
            onclick={() => onResize(id, option)}
          >{option.toUpperCase()}</button>
        {/each}
        {#if onRemove}
          <button type="button" class="widget-remove" aria-label={`Remove ${title}`} onclick={() => onRemove(id)}>
            ×
          </button>
        {/if}
      </div>
    {/if}
  </header>

  {#if reading}
    <p class="widget-value">{reading.value}</p>
    {#if reading.detail}<p class="widget-detail">{reading.detail}</p>{/if}
    {#if hasMeter}
      <div
        class="widget-meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={reading.pct}
        aria-label={title}
      >
        <span class="widget-meter-fill" style:width={`${reading.pct}%`}></span>
      </div>
    {/if}
  {:else}
    <p class="widget-empty">Waiting for data</p>
  {/if}
</article>
