<script lang="ts">
  import "./AppSquircleIcon.css";
  import { resolveAppIcon, squircleIconDataUri } from "./app-icons.ts";
  import type { ChromeProfile } from "./chrome-profile.ts";

  let {
    app,
    chrome = "macos",
    radius = "inherit",
    onImageError,
  }: {
    app: string;
    chrome?: ChromeProfile;
    radius?: string;
    onImageError?: () => void;
  } = $props();

  let visual = $derived(resolveAppIcon(app, chrome));
  let failedSrc = $state<string | null>(null);
  let showImage = $derived(Boolean(visual.image) && failedSrc !== visual.image);
  let failedGlyph = $state<string | null>(null);

  function handleImgError() {
    failedSrc = visual.image;
    onImageError?.();
  }
</script>

<span
  class="aos-squircle"
  style:--squircle-r={radius}
  style:background={showImage ? visual.brandBg ?? "transparent" : visual.gradient}
  data-app-icon={app}
  aria-hidden="true"
>
  {#if showImage && visual.image}
    <img
      class="aos-squircle-img"
      style:width={visual.brandScale}
      style:height={visual.brandScale}
      style:transform={visual.markScale ? `scale(${visual.markScale})` : undefined}
      src={visual.image}
      alt=""
      loading="lazy"
      draggable="false"
      onerror={handleImgError}
    />
  {:else if !visual.image?.startsWith("data:") && failedGlyph !== app}
    <img
      class="aos-squircle-img"
      src={squircleIconDataUri(app)}
      alt=""
      draggable="false"
      onerror={() => { failedGlyph = app; }}
    />
  {:else}
    <span class="aos-squircle-mono">{visual.monogram}</span>
  {/if}
</span>
