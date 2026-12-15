<script lang="ts">
  let { x, y, zoom, label, nodeId, handle, active, color, activate, onKeyActivate, multiple = false }: {
    x: number; y: number; zoom: number; label: string; nodeId: string;
    handle?: string; active?: boolean; multiple?: boolean; color?: string;
    activate: () => void;
    onKeyActivate: (event: KeyboardEvent, fn: () => void) => void;
  } = $props();
</script>

<g transform={`translate(${x} ${y})`} class="wf-port"
  data-port-out={handle ? `${nodeId}:${handle}` : undefined} data-port-in={!handle ? nodeId : undefined}
  role="button" tabindex="0" aria-label={label} aria-pressed={active}
  onclick={e => { e.stopPropagation(); activate(); }} onkeydown={e => onKeyActivate(e, activate)}>
  <circle r={Math.min(multiple ? 12 : 40, 25 / zoom)} fill="transparent" />
  <circle r={handle ? 6 : 8} fill={active || !handle ? "var(--accent)" : color}
    stroke={handle ? "var(--panel-solid)" : "var(--accent-text)"} stroke-width="2" />
</g>

<style>
  .wf-port { cursor: pointer; }
  .wf-port:focus-visible circle:last-child { stroke: var(--accent); stroke-width: 4; }
</style>
