<script lang="ts">
  import AppleSegmented from "./AppleSegmented.svelte";
  import { CHROME_PROFILES, type ChromeChoice, type ChromeProfile } from "./chrome-profile.ts";

  let {
    role,
    openWindowCount,
    nightShift,
    onToggleNightShift,
    resolvedChrome,
    authenticated,
    signingOut,
    onSignOut,
    onClose,
    onNotifications,
    onShowThemes,
    themeSegment,
    onThemeSegment,
    chromeChoice,
    onChromeSelect,
  }: {
    role: string | null;
    openWindowCount: number;
    nightShift: boolean;
    onToggleNightShift: () => void;
    resolvedChrome: ChromeProfile;
    authenticated: boolean;
    signingOut: boolean;
    onSignOut?: () => void;
    onClose: () => void;
    onNotifications: () => void;
    onShowThemes: () => void;
    themeSegment: string;
    onThemeSegment: (next: string) => void;
    chromeChoice: ChromeChoice;
    onChromeSelect: (event: Event) => void;
  } = $props();

  const THEME_OPTIONS = [
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
    { value: "auto", label: "Auto" },
  ];
</script>

<div class="cc-session-card">
  <div class="cc-session-row">
    <div class="cc-session-meta" aria-label="Workspace summary">
      <span class="cc-meta-chip">{role ?? "Signed out"}</span>
      <span class="cc-meta-chip">{openWindowCount} {openWindowCount === 1 ? "window" : "windows"}</span>
    </div>
    <button
      type="button"
      class="cc-night-pill"
      class:active={nightShift}
      aria-pressed={nightShift}
      onclick={onToggleNightShift}
    >
      Night Shift
    </button>
  </div>

  {#if resolvedChrome === "ios" && authenticated && onSignOut}
    <details class="cc-account">
      <summary>Account</summary>
      <button type="button" disabled={signingOut} onclick={() => { onClose(); onSignOut?.(); }}>
        {signingOut ? "Signing out..." : "Sign out"}
      </button>
    </details>
  {/if}
  {#if role}
    <div class="cc-select-grid">
      <button type="button" onclick={onNotifications}>Notification Center</button>
      <button type="button" onclick={onShowThemes}>Theme presets</button>
    </div>
  {/if}
  <div class="cc-select-grid">
    <div class="cc-field cc-field-theme">
      <span class="cc-field-label">Theme</span>
      <AppleSegmented
        options={THEME_OPTIONS}
        value={themeSegment}
        ariaLabel="Theme mode"
        onChange={onThemeSegment}
      />
    </div>

    <div class="cc-field">
      <label for="cc-chrome-select">Shell chrome</label>
      <select
        id="cc-chrome-select"
        aria-label="Shell chrome"
        title="Shell chrome"
        value={chromeChoice}
        onchange={onChromeSelect}
      >
        <option value="auto">Auto ({resolvedChrome})</option>
        {#each CHROME_PROFILES as profile (profile.id)}
          <option value={profile.id}>{profile.label}</option>
        {/each}
      </select>
    </div>
  </div>
</div>

<style>
  :global(.cc-phone) :is(.cc-select-grid button, .cc-night-pill, .cc-field select),
  :global(.cc-phone) .cc-field-theme :global(.aos-seg-btn) {
    min-height: 48px;
  }

  .cc-session-card {
    background: rgba(120, 120, 128, 0.16);
    border-radius: 18px;
    padding: 11px 12px;
    display: grid;
    gap: 10px;
  }

  .cc-session-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .cc-session-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .cc-meta-chip {
    font-size: 11px;
    font-weight: 600;
    line-height: 1.2;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--fill, rgba(118, 118, 128, 0.14));
    color: var(--label, #1c1c1e);
    text-transform: capitalize;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .cc-meta-chip {
      background: var(--fill, rgba(120, 120, 128, 0.24));
      color: var(--label, #ffffff);
    }
  }

  :global(:root[data-theme="dark"]) .cc-meta-chip {
    background: var(--fill, rgba(120, 120, 128, 0.24));
    color: var(--label, #ffffff);
  }

  .cc-night-pill {
    min-height: 24px;
    height: 24px;
    padding: 0 9px;
    border: 0;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: rgba(120, 120, 128, 0.3);
    color: var(--label, #1c1c1e);
    white-space: nowrap;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .cc-night-pill {
      color: var(--label, #ffffff);
    }
  }

  :global(:root[data-theme="dark"]) .cc-night-pill {
    color: var(--label, #ffffff);
  }

  .cc-night-pill.active {
    background: #ff9f0a;
    color: #ffffff;
  }

  @media (pointer: coarse), (max-width: 640px) {
    .cc-night-pill {
      min-height: 44px;
      height: auto;
      padding: 0 12px;
    }
  }

  .cc-select-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    min-width: 0;
  }

  .cc-field {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .cc-field-theme {
    gap: 6px;
    min-width: 0;
    overflow: visible;
  }

  /* The segmented row is nowrap and 28px tall for desktop. Give this card a
     wrapping track so Auto, Light, and Dark stay inside the panel. */
  .cc-field-theme :global(.aos-seg.aos-seg) {
    display: flex;
    flex-wrap: wrap;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow: visible;
    box-sizing: border-box;
  }

  .cc-field-label {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--label2, rgba(60, 60, 67, 0.6));
  }

  .cc-field label {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--label2, rgba(60, 60, 67, 0.6));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .cc-field label {
      color: var(--label2, rgba(235, 235, 245, 0.6));
    }
  }

  :global(:root[data-theme="dark"]) .cc-field label {
    color: var(--label2, rgba(235, 235, 245, 0.6));
  }

  .cc-field select {
    min-height: 30px;
    height: 30px;
    padding: 0 8px;
    border-radius: 9px;
    border: 0.5px solid var(--sep, rgba(60, 60, 67, 0.16));
    background: var(--fill, rgba(118, 118, 128, 0.14));
    color: var(--label, #1c1c1e);
    font-size: 12px;
    font-weight: 500;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .cc-field select {
      border-color: var(--sep, rgba(255, 255, 255, 0.12));
      background: var(--fill, rgba(120, 120, 128, 0.24));
      color: var(--label, #ffffff);
    }
    :global(:root:not([data-theme="light"])) .cc-field select option {
      background: var(--elev, #2c2c2e);
      color: var(--label, #ffffff);
    }
  }

  :global(:root[data-theme="dark"]) .cc-field select {
    border-color: var(--sep, rgba(255, 255, 255, 0.12));
    background: var(--fill, rgba(120, 120, 128, 0.24));
    color: var(--label, #ffffff);
  }

  :global(:root[data-theme="dark"]) .cc-field select option {
    background: var(--elev, #2c2c2e);
    color: var(--label, #ffffff);
  }

  .cc-account :is(summary, button) {
    cursor: pointer;
    min-height: 44px;
    padding-inline: 12px;
    line-height: 44px;
    width: 100%;
    text-align: start;
  }
</style>
