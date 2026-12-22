<script lang="ts">
  import { CHROME_PROFILES, isChromeChoice, type ChromeChoice, type ChromeProfile } from "./chrome-profile.ts";

  // Status bar of the iOS / iPadOS shell (IosHomeScreen). It shows the clock, brand pill,
  // Dynamic Island, shell chrome picker, Control Center and sign out. The pull-down gesture
  // belongs to the parent, which passes the pointer handlers in.
  let {
    authenticated,
    isFramed,
    isPadMode,
    isPhoneBezel,
    showingWindows,
    navScrolled,
    onPhoto,
    activeNow,
    chromeChoice,
    resolvedChrome,
    signingOut,
    onChromeChange,
    onOpenControl,
    onSignOut,
    onPullStart,
    onPullMove,
    onPullEnd,
    onPullCancel,
  }: {
    authenticated: boolean;
    isFramed: boolean;
    isPadMode: boolean;
    isPhoneBezel: boolean;
    showingWindows: boolean;
    navScrolled: boolean;
    /** The wallpaper is one of the bundled pictures, which are all dark behind this bar. */
    onPhoto: boolean;
    activeNow: Date;
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    signingOut: boolean;
    onChromeChange: (choice: ChromeChoice) => void;
    onOpenControl: () => void;
    onSignOut: () => void;
    onPullStart: (event: PointerEvent) => void;
    onPullMove: (event: PointerEvent) => void;
    onPullEnd: (event: PointerEvent) => void;
    onPullCancel: (event: PointerEvent) => void;
  } = $props();

  let statusTime = $derived.by(() => {
    const hours = activeNow.getHours() % 12 || 12;
    const mins = String(activeNow.getMinutes()).padStart(2, "0");
    return `${hours}:${mins}`;
  });
  let padStatusDate = $derived(
    activeNow.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }),
  );

  function handleChromeSelect(event: Event) {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (isChromeChoice(value)) {
      onChromeChange(value);
    }
  }
</script>

<header
  class="workspace-header ios-status-bar"
  role="group"
  aria-label="Status bar. Pull down for Control Center"
  class:is-pad={isPadMode}
  class:is-fluid={!isFramed}
  class:is-native-app-spacer={!isFramed && showingWindows}
  class:is-app-open={showingWindows}
  class:is-scrolled={navScrolled}
  class:is-on-photo={onPhoto}
  onpointerdown={onPullStart}
  onpointermove={onPullMove}
  onpointerup={onPullEnd}
  onpointercancel={onPullCancel}
>
  <div class="ios-status-left">
    {#if isFramed}
      <time class="header-clock ios-time" datetime={activeNow.toISOString()}>
        {statusTime}{#if isPadMode}<span class="ios-pad-date"> · {padStatusDate}</span>{/if}
      </time>
    {/if}
    <span class="ios-brand-pill">
      <img src="/icon.svg" alt="" class="ios-brand-mark" width="14" height="14" />
      <span class="ios-brand-name">MSO</span>
    </span>
  </div>

  {#if isPhoneBezel}
    <div class="ios-dynamic-island" aria-hidden="true">
      <span class="ios-island-lens"></span>
    </div>
  {/if}

  <div class="session-actions ios-status-actions">
    <select
      class="ios-chrome-select"
      aria-label="Shell chrome"
      title="Shell chrome"
      value={chromeChoice}
      onchange={handleChromeSelect}
    >
      <option value="auto">Auto ({resolvedChrome})</option>
      {#each CHROME_PROFILES as profile (profile.id)}
        <option value={profile.id}>{profile.label}</option>
      {/each}
    </select>

    <button
      type="button"
      class="ios-status-btn ios-cc-trigger"
      aria-label="Open Control Center"
      title="Control Center"
      onclick={onOpenControl}
    >
      <svg class="ios-wifi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.8 8.5a14 14 0 0 1 18.4 0" />
        <path d="M5.7 12a10 10 0 0 1 12.6 0" />
        <path d="M8.6 15.4a5.6 5.6 0 0 1 6.8 0" />
        <circle cx="12" cy="18.8" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    </button>

    {#if authenticated}
      <button
        type="button"
        class="ios-status-btn ios-signout-btn"
        aria-label={signingOut ? "Signing out..." : "Sign out"}
        title={signingOut ? "Signing out..." : "Sign out"}
        disabled={signingOut}
        onclick={onSignOut}
      >
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M8 3.5H5.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2H8" />
          <path d="M12.5 6.5 16 10l-3.5 3.5M16 10H7.5" />
        </svg>
        <span class="sr-only">{signingOut ? "Signing out..." : "Sign out"}</span>
      </button>
    {/if}
  </div>
</header>

<style>
  /* Authentic iOS / iPadOS Status Bar */
  :global(.ios-shell) .ios-status-bar.workspace-header,
  :global(.workspace[data-chrome="ios"][data-ios-style="modern"]) :global(.ios-shell) .ios-status-bar.workspace-header {
    /* The shell is viewport-locked, so the bar never needs to stick or pin itself. */
    position: relative;
    z-index: 40;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 6px;
    height: 50px;
    min-height: 48px;
    padding: 0 14px;
    background: transparent;
    border-bottom: 0;
    box-shadow: none;
    color: var(--label, #1c1c1e);
    text-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    flex-shrink: 0;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    /* Top safe area owns the pull-down gesture; horizontal panning stays native. */
    touch-action: pan-x;
  }

  :global(.ios-shell) .ios-status-bar.workspace-header.is-on-photo:not(.is-app-open),
  :global(.workspace[data-chrome="ios"][data-ios-style="modern"]) :global(.ios-shell) .ios-status-bar.workspace-header.is-on-photo:not(.is-app-open) {
    color: #ffffff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) :global(.ios-shell) .ios-status-bar.workspace-header {
      color: #ffffff;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    }
  }

  :global(:root[data-theme="dark"]) :global(.ios-shell) .ios-status-bar.workspace-header {
    color: #ffffff;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  }

  :global(.ios-shell) .ios-status-bar.workspace-header.is-pad,
  :global(.workspace[data-chrome="ios"][data-ios-style="modern"]) :global(.ios-shell) .ios-status-bar.workspace-header.is-pad {
    height: 32px;
    min-height: 30px;
    padding: 0 22px;
  }

  :global(.ios-shell) .ios-status-bar.workspace-header.is-app-open,
  :global(.workspace[data-chrome="ios"][data-ios-style="modern"]) :global(.ios-shell) .ios-status-bar.workspace-header.is-app-open {
    background: transparent;
    color: var(--label, var(--text));
    text-shadow: none;
  }

  /* Real fluid iPhone Home Screen: one real top safe-area inset, no simulated hardware. */
  :global(.ios-shell) .ios-status-bar.workspace-header.is-fluid:not(.is-app-open),
  :global(.workspace[data-chrome="ios"][data-ios-style="modern"]) :global(.ios-shell)
    .ios-status-bar.workspace-header.is-fluid:not(.is-app-open) {
    height: auto;
    min-height: calc(env(safe-area-inset-top, 0px) + 44px);
    padding-top: env(safe-area-inset-top, 0px);
    padding-right: max(14px, env(safe-area-inset-right, 0px));
    padding-bottom: 4px;
    padding-left: max(14px, env(safe-area-inset-left, 0px));
  }

  /* Real fluid iPhone open app: pure top safe-area pull-down strip above MobileAppBar. */
  :global(.ios-shell) .ios-status-bar.workspace-header.is-native-app-spacer,
  :global(.workspace[data-chrome="ios"][data-ios-style="modern"]) :global(.ios-shell)
    .ios-status-bar.workspace-header.is-native-app-spacer {
    height: env(safe-area-inset-top, 0px);
    min-height: env(safe-area-inset-top, 0px);
    padding: 0;
    overflow: hidden;
  }

  /* Never let the strip's flex children peek into the real iOS status bar. */
  :global(.ios-shell) .ios-status-bar.is-native-app-spacer > * {
    display: none;
  }

  /* No fake Dynamic Island on a real phone, so the chrome select can breathe. */
  :global(.ios-shell) .ios-status-bar.is-fluid .ios-chrome-select {
    max-width: 104px;
    padding: 0 6px;
    font-size: 12px;
  }

  /* Framed desktop bezel keeps the compact simulated bar clear of the 118px island. */
  :global(.ios-shell) .ios-status-bar:not(.is-fluid):not(.is-pad) .ios-chrome-select,
  :global(.ios-shell) .ios-status-bar:not(.is-fluid):not(.is-pad) .ios-status-btn {
    height: 30px;
    min-height: 30px;
    min-width: 30px;
    max-width: 54px;
  }

  .ios-status-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 0 1 auto;
    flex-wrap: nowrap;
    overflow: hidden;
  }

  :global(.ios-shell) .ios-status-bar .ios-time {
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
    color: inherit;
    padding: 0;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .ios-status-bar.is-pad .ios-time {
    font-size: 13.5px;
  }

  .ios-pad-date {
    font-weight: 500;
    opacity: 0.92;
  }

  :global(.ios-shell) .ios-brand-pill {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
    border: 0.5px solid rgba(255, 255, 255, 0.24);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: inherit;
    flex-shrink: 0;
  }

  .ios-status-bar.is-app-open .ios-brand-pill {
    background: color-mix(in srgb, var(--label, var(--text)) 8%, transparent);
    border-color: color-mix(in srgb, var(--label, var(--text)) 14%, transparent);
  }

  .ios-brand-mark {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    flex-shrink: 0;
    display: block;
  }

  /* Authentic iPhone Dynamic Island */
  .ios-dynamic-island {
    position: absolute;
    left: 50%;
    top: 9px;
    transform: translateX(-50%);
    width: 118px;
    height: 32px;
    border-radius: 20px;
    background: #000000;
    box-shadow: inset 0 0 0 0.5px rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-right: 11px;
    pointer-events: none;
    z-index: 2;
  }

  .ios-island-lens {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: radial-gradient(circle at 38% 38%, #1e293b 0%, #090d16 55%, #000000 100%);
    box-shadow: inset 0 0 0 1px rgba(59, 130, 246, 0.22);
  }

  /* Hide Dynamic Island on narrow phones (<= 369px) and at 200% font scale */
  @media (max-width: 23.125rem) {
    .ios-dynamic-island {
      display: none;
    }

    :global(.ios-shell) .ios-status-bar.workspace-header {
      padding: 0 10px;
    }
  }

  :global(.ios-shell) .ios-status-bar .ios-status-actions.session-actions {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
    flex-wrap: nowrap;
    width: auto;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }

  :global(.ios-shell) .ios-status-bar.is-pad .ios-status-actions.session-actions {
    gap: 6px;
  }

  :global(.ios-shell) .ios-status-bar .ios-chrome-select {
    height: 44px;
    min-height: 44px;
    min-width: 44px;
    max-width: 46px;
    padding: 0 1px;
    font-size: 10.5px;
    font-weight: 500;
    line-height: 1;
    color: inherit;
    background: transparent;
    border: 0;
    border-radius: 6px;
    flex-shrink: 1;
    cursor: pointer;
    text-overflow: ellipsis;
  }

  :global(.ios-shell) .ios-status-bar .ios-chrome-select:focus-visible,
  :global(.ios-shell) .ios-status-bar .ios-status-btn:focus-visible {
    outline: 2px solid currentColor;
    outline-offset: 2px;
    border-radius: 7px;
  }

  .ios-status-bar.is-pad .ios-chrome-select {
    height: 24px;
    min-height: 24px;
    max-width: 96px;
    padding: 0 4px;
    font-size: 11px;
  }

  :global(.ios-shell) .ios-status-bar .ios-chrome-select option {
    background: #141724;
    color: #f8fafc;
  }

  :global(.ios-shell) .ios-status-bar .ios-status-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 44px;
    min-height: 44px;
    min-width: 44px;
    padding: 0 2px;
    border-radius: 7px;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1;
    flex-shrink: 0;
    box-shadow: none;
  }

  :global(.ios-shell) .ios-status-bar .ios-status-btn:hover {
    background: color-mix(in srgb, currentColor 14%, transparent);
  }

  :global(.ios-shell) .ios-status-bar .ios-signout-btn svg {
    width: 14px;
    height: 14px;
    display: block;
    flex-shrink: 0;
  }

  .ios-status-bar.is-pad .ios-status-btn {
    height: 24px;
    min-height: 24px;
    min-width: 24px;
  }

  .ios-status-bar.is-pad .ios-signout-btn {
    padding: 0 8px;
  }

  .ios-wifi-icon {
    width: 16px;
    height: 16px;
    display: block;
    flex-shrink: 0;
  }

  :global(:root[data-high-contrast="true"]) :global(.ios-shell) .ios-status-bar.workspace-header {
    background: #0b0d14;
    color: #ffffff;
    border-bottom: 1.5px solid #ffffff;
  }
</style>
