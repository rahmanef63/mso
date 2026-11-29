<script lang="ts">
  import "./AppleSlider.css";
  const SPRITE_ALIASES: Readonly<Record<string, string>> = {
    brightness: "g-sun",
    sun: "g-sun",
    moon: "g-moon",
    volume: "g-speaker",
    speaker: "g-speaker",
    textsize: "g-textsize",
    sliders: "g-sliders",
    plus: "g-plus",
    photo: "g-photo",
    bell: "g-bell",
    wifi: "g-wifi",
    bluetooth: "g-bluetooth",
    gear: "g-gear",
    globe: "g-globe",
    clock: "g-clock",
    lock: "g-lock",
    share: "g-share",
    trash: "g-trash",
    info: "g-info",
    search: "g-search",
    check: "g-check",
    xmark: "g-xmark",
    play: "g-play",
    pause: "g-pause",
  };

  let {
    value,
    min = 0,
    max = 100,
    ariaLabel,
    leftIcon,
    rightIcon,
    disabled = false,
    onChange,
  }: {
    value: number;
    min?: number;
    max?: number;
    ariaLabel: string;
    leftIcon?: string;
    rightIcon?: string;
    disabled?: boolean;
    onChange: (value: number) => void;
  } = $props();

  let controlEl = $state<HTMLDivElement | null>(null);
  let dragging = $state(false);

  let safeMin = $derived(Number.isFinite(min) ? min : 0);
  let safeMax = $derived(Number.isFinite(max) && max > safeMin ? max : safeMin + 100);
  let clamped = $derived(
    Number.isFinite(value) ? Math.max(safeMin, Math.min(safeMax, value)) : safeMin,
  );
  let ratio = $derived((clamped - safeMin) / (safeMax - safeMin));
  let pct = $derived(`${(ratio * 100).toFixed(2)}%`);

  function resolveSpriteId(icon?: string): string | null {
    if (!icon) return null;
    if (icon.startsWith("g-")) return icon;
    return SPRITE_ALIASES[icon.toLowerCase()] ?? null;
  }

  function updateFromClientX(clientX: number) {
    if (disabled || !controlEl) return;
    const rect = controlEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawRatio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const next = Math.round(safeMin + rawRatio * (safeMax - safeMin));
    if (next !== clamped) {
      onChange(next);
    }
  }

  function handlePointerDown(event: PointerEvent) {
    if (disabled) return;
    dragging = true;
    const el = event.currentTarget as HTMLElement;
    if (typeof el.setPointerCapture === "function") {
      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture optional */
      }
    }
    updateFromClientX(event.clientX);
  }

  function handlePointerMove(event: PointerEvent) {
    if (!dragging || disabled) return;
    updateFromClientX(event.clientX);
  }

  function handlePointerEnd(event: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    const el = event.currentTarget as HTMLElement;
    if (typeof el.releasePointerCapture === "function") {
      try {
        el.releasePointerCapture(event.pointerId);
      } catch {
        /* pointer capture optional */
      }
    }
  }

  function handleRangeInput(event: Event) {
    if (disabled) return;
    const raw = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return;
    const next = Math.max(safeMin, Math.min(safeMax, Math.round(raw)));
    if (next !== clamped) {
      onChange(next);
    }
  }
</script>

<div class="aos-slider-wrap" class:is-disabled={disabled}>
  {#if leftIcon}
    {@const leftSprite = resolveSpriteId(leftIcon)}
    {#if leftSprite}
      <svg class="aos-slider-ico" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
        <use href={`#${leftSprite}`} />
      </svg>
    {:else}
      <span class="aos-slider-glyph" aria-hidden="true">{leftIcon}</span>
    {/if}
  {/if}

  <!-- The range input inside owns the semantics; this surface only forwards pointer
       position to it, so a duplicate ARIA role here would be announced twice. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={controlEl}
    class="aos-slider-control"
    style={`--ratio: ${ratio}; --pct: ${pct};`}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerEnd}
    onpointercancel={handlePointerEnd}
  >
    <div class="aos-slider-track" aria-hidden="true">
      <div class="aos-slider-fill"></div>
    </div>
    <span class="aos-slider-thumb" aria-hidden="true"></span>
    <input
      type="range"
      class="aos-slider-range"
      min={safeMin}
      max={safeMax}
      value={clamped}
      {disabled}
      aria-label={ariaLabel}
      oninput={handleRangeInput}
    />
  </div>

  {#if rightIcon}
    {@const rightSprite = resolveSpriteId(rightIcon)}
    {#if rightSprite}
      <svg class="aos-slider-ico" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
        <use href={`#${rightSprite}`} />
      </svg>
    {:else}
      <span class="aos-slider-glyph is-lg" aria-hidden="true">{rightIcon}</span>
    {/if}
  {/if}
</div>

