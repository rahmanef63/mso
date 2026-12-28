<script lang="ts">
  import { CHROME_PROFILES, type ChromeChoice, type ChromeProfile } from "./chrome-profile.ts";
  import type { WindowState } from "./window-store.ts";

  let {
    authenticated = false,
    role = null,
    chromeChoice,
    resolvedChrome,
    openWindows = [],
    signingOut = false,
    dateLabel,
    timeLabel,
    focusOverlay,
    onKeydown,
    onClose,
    onOpenControl,
    onOpenPalette,
    onOpenShortcuts,
    onOpenSettings,
    onCycleWallpaper,
    onChromeSelect,
    onResume,
    onSignOut,
  }: {
    authenticated?: boolean;
    role?: string | null;
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    openWindows?: readonly WindowState[];
    signingOut?: boolean;
    dateLabel: string;
    timeLabel: string;
    focusOverlay: (node: HTMLElement) => void | (() => void);
    onKeydown: (event: KeyboardEvent) => void;
    onClose: () => void;
    onOpenControl: () => void;
    onOpenPalette: () => void;
    onOpenShortcuts: () => void;
    onOpenSettings: () => void;
    onCycleWallpaper?: () => void;
    onChromeSelect: (event: Event) => void;
    onResume: (win: WindowState) => void;
    onSignOut: () => void;
  } = $props();
</script>

<div
  id="android-shade-panel"
  class="android-shade"
  role="dialog"
  aria-modal="true"
  {@attach focusOverlay}
  aria-labelledby="android-shade-title"
  tabindex="-1"
  onclick={(e) => e.stopPropagation()}
  onkeydown={onKeydown}
>
  <header class="android-shade-head">
    <div>
      <h2 id="android-shade-title">Quick Settings</h2>
      <span class="android-shade-date">{dateLabel} · {timeLabel}</span>
    </div>
    <button type="button" class="android-shade-close" onclick={onClose}>
      Close
    </button>
  </header>

  <div class="android-qs-grid">
    <button
      type="button"
      class="android-qs-tile"
      onclick={() => { onClose(); onOpenControl(); }}
    >
      <span class="android-qs-title">Controls</span>
      <span class="android-qs-sub">Theme and lock</span>
    </button>
    <button
      type="button"
      class="android-qs-tile"
      onclick={() => { onClose(); onOpenPalette(); }}
    >
      <span class="android-qs-title">Commands</span>
      <span class="android-qs-sub">Search workspace</span>
    </button>
    <button
      type="button"
      class="android-qs-tile"
      onclick={() => { onClose(); onOpenShortcuts(); }}
    >
      <span class="android-qs-title">Shortcuts</span>
      <span class="android-qs-sub">Keyboard map</span>
    </button>
    {#if authenticated}
      <button
        type="button"
        class="android-qs-tile"
        onclick={() => { onClose(); onOpenSettings(); }}
      >
        <span class="android-qs-title">Settings</span>
        <span class="android-qs-sub">Host options</span>
      </button>
    {/if}
    {#if onCycleWallpaper}
      <button
        type="button"
        class="android-qs-tile"
        onclick={() => { onCycleWallpaper(); }}
      >
        <span class="android-qs-title">Wallpaper</span>
        <span class="android-qs-sub">Cycle backdrop</span>
      </button>
    {/if}
  </div>

  <div class="android-shade-account">
    <label class="android-shade-field">
      Shell
      <select aria-label="Shell chrome" value={chromeChoice} onchange={onChromeSelect}>
        <option value="auto">Auto ({resolvedChrome})</option>
        {#each CHROME_PROFILES as profile (profile.id)}
          <option value={profile.id}>{profile.label}</option>
        {/each}
      </select>
    </label>
    {#if authenticated}
      {#if role}
        <span class="role-badge">{role}</span>
      {/if}
      <button type="button" class="android-shade-signout" disabled={signingOut} onclick={onSignOut}>
        {signingOut ? "Signing out..." : "Sign out"}
      </button>
    {/if}
  </div>

  <div class="android-notif-section">
    <h3>Notifications</h3>
    {#if openWindows.length === 0}
      <p class="android-notif-empty">No active notifications</p>
    {:else}
      <ul class="android-notif-list" role="list">
        {#each openWindows as win (win.id)}
          <li class="android-notif-row">
            <div class="android-notif-copy">
              <span class="android-notif-name">{win.title}</span>
              <span class="android-notif-meta">{win.minimized ? "Minimized" : "Running"}</span>
            </div>
            <button type="button" class="android-notif-btn" onclick={() => onResume(win)}>
              Open
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  <button
    type="button"
    class="android-handle-btn"
    aria-label="Close notification shade"
    onclick={onClose}
  >
    <span class="android-handle-bar" aria-hidden="true"></span>
  </button>
</div>

<style>
  .android-shade {
    width: min(36rem, 100%);
    max-height: 85dvh;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border-radius: 0 0 28px 28px;
    background: var(--panel-solid);
    color: var(--text);
    border: 1px solid var(--border);
    border-top: 0;
    box-shadow: var(--shadow-win);
    overflow-y: auto;
  }

  .android-shade-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .android-shade-date {
    display: block;
    font-size: 0.78rem;
    color: var(--muted);
  }

  :global(.android-overlay-scrim) :is(button, select) {
    min-height: 48px;
  }

  .android-shade-close,
  .android-shade-signout,
  .android-notif-btn {
    padding: 4px 12px;
    border-radius: 999px;
  }

  .android-shade-account {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .android-shade-field {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--text);
  }

  .android-shade-signout {
    margin-left: auto;
  }

  .android-qs-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(8.5rem, 100%), 1fr));
    gap: 8px;
  }

  .android-qs-tile {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 10px 12px;
    border-radius: 18px;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    text-align: left;
  }

  .android-qs-tile:hover {
    border-color: var(--accent);
  }

  .android-qs-title {
    font-size: 0.85rem;
    font-weight: 600;
  }

  .android-qs-sub {
    font-size: 0.72rem;
    color: var(--muted);
  }

  .android-notif-section {
    display: grid;
    gap: 8px;
  }

  .android-notif-section h3 {
    margin: 0;
    font-size: 0.85rem;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .android-notif-empty {
    margin: 8px 0;
    text-align: center;
    font-size: 0.875rem;
    color: var(--muted);
  }

  .android-notif-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 8px;
  }

  .android-notif-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 16px;
    background: var(--surface);
    border: 1px solid var(--border);
  }

  .android-notif-copy {
    display: grid;
    min-width: 0;
  }

  .android-notif-name {
    font-size: 0.875rem;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .android-notif-meta {
    font-size: 0.75rem;
    color: var(--muted);
  }

  .android-handle-btn {
    align-self: center;
    display: grid;
    place-items: center;
    width: 96px;
    padding: 4px;
    background: transparent;
    border: 0;
    border-radius: 999px;
  }

  .android-handle-bar {
    width: 48px;
    height: 4px;
    border-radius: 999px;
    background: var(--muted);
    opacity: 0.55;
  }
</style>
