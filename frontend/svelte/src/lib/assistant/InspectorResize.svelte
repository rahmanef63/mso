<script lang="ts">
  let { width = $bindable(338) }: { width: number } = $props();
  let start: { x: number; width: number } | null = null;
  function set(value: number) { width = Math.round(Math.min(460, Math.max(292, value))); }
  function keys(event: KeyboardEvent) {
    const value = { ArrowUp: width + 12, ArrowDown: width - 12, ArrowLeft: width + 12, ArrowRight: width - 12, Home: 292, End: 460 }[event.key];
    if (value === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    set(value);
  }
</script>

<div class="grip" role="slider" aria-orientation="horizontal" tabindex="0" aria-label="Inspector width"
  aria-valuemin="292" aria-valuemax="460" aria-valuenow={width} aria-valuetext={width + " pixels"}
  title="Drag or use the left and right arrows to resize the inspector"
  onkeydown={keys}
  onpointerdown={(event) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start = { x: event.clientX, width };
  }}
  onpointermove={(event) => {
    if (start && event.currentTarget.hasPointerCapture(event.pointerId)) set(start.width + start.x - event.clientX);
  }}
  onlostpointercapture={() => start = null}
></div>

<style>
  .grip {
    z-index: 1; flex: 0 0 12px; margin-inline: -6px; cursor: col-resize; touch-action: none;
    display: grid; justify-content: center; user-select: none;
  }
  .grip::after { content: ""; width: 3px; }
  .grip:is(:hover, :focus-visible, :active)::after { background: var(--accent); }
</style>
