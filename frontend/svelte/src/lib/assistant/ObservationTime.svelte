<script lang="ts">
  let { value }: { value?: number | string } = $props();
  let date = $derived(typeof value === "number" ? new Date(value) : new Date(value ?? ""));
  const format = new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
</script>

{#if Number.isFinite(date.getTime()) && date.getTime() > 0}
  <time datetime={date.toISOString()} title={date.toLocaleString()}>{format.format(date)}</time>
{:else}
  <span>Not reported</span>
{/if}

<style>
  time, span { color: var(--muted); font-size: 0.9em; font-variant-numeric: tabular-nums; }
</style>
