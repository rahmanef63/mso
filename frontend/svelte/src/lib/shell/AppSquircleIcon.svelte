<script lang="ts">
  import "./AppSquircleIcon.css";
  import { resolveAppIcon } from "./app-icons.ts";
  import type { ChromeProfile } from "./chrome-profile.ts";

  let {
    app,
    chrome = "macos",
    radius = "23%",
    onImageError,
  }: {
    app: string;
    chrome?: ChromeProfile;
    radius?: string;
    /** Called once when the app's image fails to load, so a caller that tracks broken
     *  images for its own purposes can record it instead of re-rendering the fallback. */
    onImageError?: () => void;
  } = $props();

  let visual = $derived(resolveAppIcon(app, chrome));
  let failedSrc = $state<string | null>(null);
  let showImage = $derived(Boolean(visual.image) && failedSrc !== visual.image);

  function handleImgError() {
    failedSrc = visual.image;
    onImageError?.();
  }
</script>

<span
  class="aos-squircle"
  class:has-brand-tile={Boolean(visual.brandBg)}
  style={`--squircle-r: ${radius}; background: ${visual.brandBg ?? visual.gradient};`}
  data-app-icon={app}
>
  {#if showImage && visual.image}
    <img
      class="aos-squircle-img"
      style={visual.brandScale ? `scale: ${visual.brandScale};` : undefined}
      src={visual.image}
      alt=""
      loading="lazy"
      draggable="false"
      onerror={handleImgError}
    />
  {:else}
    <svg
      class="aos-squircle-glyph"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {#if app === "workflows"}
        <circle cx="6" cy="6.5" r="2.4" fill="currentColor" fill-opacity="0.22" />
        <circle cx="18" cy="6.5" r="2.4" fill="currentColor" fill-opacity="0.22" />
        <circle cx="12" cy="17.5" r="2.4" fill="currentColor" fill-opacity="0.22" />
        <path d="M8.4 6.5h7.2M7.3 8.6l3.4 6.8M16.7 8.6l-3.4 6.8" />
      {:else if app === "n8n"}
        <path d="M13.2 3.2L6.6 12.6h4.9l-1 8.2 6.9-9.4h-5l.8-8.2z" fill="currentColor" fill-opacity="0.22" />
      {:else if app === "organization"}
        <rect x="9.5" y="3.5" width="5" height="4" rx="1.2" fill="currentColor" fill-opacity="0.22" />
        <rect x="3.5" y="16" width="5" height="4" rx="1.2" fill="currentColor" fill-opacity="0.22" />
        <rect x="15.5" y="16" width="5" height="4" rx="1.2" fill="currentColor" fill-opacity="0.22" />
        <path d="M12 7.5v4.2M6 16v-2.2a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2V16" />
      {:else if app === "camoufox"}
        <circle cx="12" cy="12" r="8.2" />
        <polygon points="15.6,8.4 13.4,13.4 8.4,15.6 10.6,10.6" fill="currentColor" fill-opacity="0.28" />
        <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      {:else if app === "bot-desktops"}
        <rect x="3.5" y="4.5" width="17" height="12" rx="2.2" fill="currentColor" fill-opacity="0.16" />
        <path d="M9 19.5h6M12 16.5v3M7 8.5h10M7 11.8h6" />
      {:else if app === "services" || app === "settings" || app === "shell-settings"}
        <circle cx="12" cy="12" r="3.2" fill="currentColor" fill-opacity="0.22" />
        <circle cx="12" cy="12" r="7.2" stroke-dasharray="2.4 2.4" />
        <path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2" />
      {:else if app === "packages"}
        <path d="M12 3.2L19.5 7.4v9.2L12 20.8 4.5 16.6V7.4L12 3.2z" fill="currentColor" fill-opacity="0.18" />
        <path d="M12 12v8.8M12 12L4.5 7.4M12 12l7.5-4.6M8.3 5.3l7.4 4.3" />
      {:else if app === "apps"}
        <rect x="4" y="4" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24" />
        <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24" />
        <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24" />
        <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.7" fill="currentColor" fill-opacity="0.24" />
      {:else if app === "clipboard"}
        <rect x="5.5" y="5.5" width="13" height="15" rx="2.2" fill="currentColor" fill-opacity="0.16" />
        <rect x="9" y="3.3" width="6" height="3.4" rx="1.1" fill="currentColor" fill-opacity="0.32" />
        <path d="M9 11.5h6M9 15.2h4.2" />
      {:else if app === "devices"}
        <rect x="3" y="5.5" width="12" height="9" rx="1.6" fill="currentColor" fill-opacity="0.18" />
        <path d="M5.5 17.5h7" />
        <rect x="15.5" y="8" width="5.5" height="10.5" rx="1.5" fill="currentColor" fill-opacity="0.26" />
      {:else if app === "infra"}
        <path d="M7.2 14.5a3.8 3.8 0 0 1-.4-7.5A5 5 0 0 1 16.6 6.5a3.5 3.5 0 0 1-.2 8H7.2z" fill="currentColor" fill-opacity="0.2" />
        <rect x="5" y="16.5" width="14" height="3.6" rx="1.2" fill="currentColor" fill-opacity="0.24" />
        <circle cx="8" cy="18.3" r="0.7" fill="currentColor" stroke="none" />
      {:else if app === "memory"}
        <circle cx="12" cy="5.5" r="2" fill="currentColor" fill-opacity="0.28" />
        <circle cx="5.8" cy="12" r="2" fill="currentColor" fill-opacity="0.28" />
        <circle cx="18.2" cy="12" r="2" fill="currentColor" fill-opacity="0.28" />
        <circle cx="12" cy="18.5" r="2" fill="currentColor" fill-opacity="0.28" />
        <circle cx="12" cy="12" r="2.2" fill="currentColor" />
        <path d="M12 7.5v2.3M12 14.2v2.3M7.8 12h2M14.2 12h2M7.3 10.6l3.3-3.5M16.7 10.6l-3.3-3.5" />
      {:else if app === "pickers"}
        <path d="M12 3.8a8.2 8.2 0 1 0 0 16.4h1.1a2.1 2.1 0 0 0 1.4-3.6 1.7 1.7 0 0 1 1.2-2.9h1.4a3.1 3.1 0 0 0 3.1-3.1A7.6 7.6 0 0 0 12 3.8z" fill="currentColor" fill-opacity="0.18" />
        <circle cx="8.2" cy="10.2" r="1.1" fill="currentColor" stroke="none" />
        <circle cx="12" cy="8.2" r="1.1" fill="currentColor" stroke="none" />
        <circle cx="15.8" cy="10.2" r="1.1" fill="currentColor" stroke="none" />
      {:else if app === "media" || app === "image-editor" || app === "media-studio" || app === "reel-editor"}
        <rect x="3.5" y="5" width="17" height="14" rx="2.6" fill="currentColor" fill-opacity="0.18" />
        <circle cx="8.8" cy="9.8" r="1.6" fill="currentColor" stroke="none" />
        <path d="M5 17l4.4-4.2 3.2 3 2.8-2.6 3.6 3.8" />
      {:else if app === "docs"}
        <path d="M6.5 3.8h7.5L18.5 8.3v11.9a1.4 1.4 0 0 1-1.4 1.4H6.5a1.4 1.4 0 0 1-1.4-1.4V5.2a1.4 1.4 0 0 1 1.4-1.4z" fill="currentColor" fill-opacity="0.18" />
        <path d="M13.8 3.8v4.6h4.7M8.5 12h7M8.5 15.6h5" />
      {:else if app === "terminal"}
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.6" fill="currentColor" fill-opacity="0.18" />
        <path d="M7.5 9.6l3.2 2.6-3.2 2.6M12.5 15h4" />
      {:else if app === "assistant"}
        <path d="M12 3.5l2.1 5.4 5.4 2.1-5.4 2.1L12 18.5l-2.1-5.4-5.4-2.1 5.4-2.1L12 3.5z" fill="currentColor" fill-opacity="0.26" />
      {:else if app === "files"}
        <path d="M3.5 7.6a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.6a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.6z" fill="currentColor" fill-opacity="0.22" />
      {:else if app === "editor"}
        <path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5.5l-3 13" />
      {:else if app === "processes" || app === "inspector"}
        <path d="M3.5 12h3.8l2.2-5.5 3.6 11 2.4-5.5h5" />
      {:else if app === "integrations" || app === "channels"}
        <path d="M9.6 14.4l4.8-4.8M7.5 12.2l-1.7 1.7a3.2 3.2 0 0 0 4.5 4.5l1.7-1.7M16.5 11.8l1.7-1.7a3.2 3.2 0 0 0-4.5-4.5L12 7.3" />
      {:else if app === "agent-vault" || app === "agent-group"}
        <path d="M12 3.5l7 3v5.4c0 4.4-2.9 7.6-7 8.8-4.1-1.2-7-4.4-7-8.8V6.5l7-3z" fill="currentColor" fill-opacity="0.2" />
        <path d="M9.5 12.2l1.8 1.8 3.5-3.8" />
      {:else}
        <path d="M12 4.2L19.5 8.5 12 12.8 4.5 8.5 12 4.2z" fill="currentColor" fill-opacity="0.26" />
        <path d="M4.5 12.4L12 16.7l7.5-4.3M4.5 16L12 20.3 19.5 16" />
      {/if}
    </svg>
  {/if}
</span>

