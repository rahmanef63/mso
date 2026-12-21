<script lang="ts">
  import type { Snippet } from "svelte";
  import { CHROME_PROFILES, isChromeChoice, type ChromeChoice, type ChromeProfile } from "./chrome-profile.ts";
  import {
    createMenuBarStatsController,
    formatMenuBarStatsSummary,
    type MenuBarStatsState,
  } from "./menubar-telemetry.ts";

  // Status items on the right of the macOS menu bar: host telemetry, shell chrome picker,
  // Control Center, network, battery, search, shortcuts, sign out and the clock. The menu bar
  // keeps the `.menubar-right` row itself and measures these items to decide what to hide.
  let {
    authenticated,
    showSystemMonitor = false,
    hiddenMenus,
    chromeChoice,
    resolvedChrome,
    signingOut = false,
    onOpenApp,
    onChromeChange,
    onShellMenu,
    onControlCenter,
    onCommandPalette,
    onShortcuts,
    onSignOut,
    onNotifications,
    aiSlot,
  }: {
    authenticated: boolean;
    showSystemMonitor?: boolean;
    hiddenMenus: readonly string[];
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    signingOut?: boolean;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onChromeChange: (choice: ChromeChoice) => void;
    onShellMenu: (event: MouseEvent) => void;
    onControlCenter: () => void;
    onCommandPalette: () => void;
    onShortcuts: () => void;
    onSignOut: () => void;
    onNotifications: () => void;
    aiSlot?: Snippet;
  } = $props();

  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];

  function formatMacClock(now: Date): string {
    const hh = now.getHours();
    const mm = String(now.getMinutes()).padStart(2, "0");
    const t12 = `${(hh % 12) || 12}:${mm}`;
    const stamp = `${WEEKDAYS[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]}`;
    return `${stamp}  ${t12} ${hh < 12 ? "AM" : "PM"}`;
  }

  type BatteryLike = {
    readonly level: number;
    readonly charging: boolean;
    addEventListener: (type: "levelchange" | "chargingchange", handler: () => void) => void;
  };
  type BatteryCapableNavigator = Navigator & { getBattery?: () => Promise<BatteryLike> };

  let clockNow = $state(new Date());
  let batteryLevel = $state<number | null>(null);
  let batteryCharging = $state(false);
  let hostOnline = $state(true);
  let statsState = $state<MenuBarStatsState>({ kind: "idle" });

  let formattedClock = $derived(formatMacClock(clockNow));
  let batteryPct = $derived(batteryLevel === null ? null : Math.round(batteryLevel * 100));

  $effect(() => {
    const timer = setInterval(() => {
      clockNow = new Date();
    }, 30_000);
    return () => clearInterval(timer);
  });

  $effect(() => {
    if (typeof navigator === "undefined") return;
    const api = (navigator as BatteryCapableNavigator).getBattery;
    if (typeof api !== "function") return;
    let cancelled = false;
    let manager: BatteryLike | null = null;
    const sync = () => {
      if (cancelled || !manager) return;
      if (!Number.isFinite(manager.level)) return;
      batteryLevel = Math.min(1, Math.max(0, manager.level));
      batteryCharging = Boolean(manager.charging);
    };
    void api
      .call(navigator)
      .then((battery) => {
        if (cancelled) return;
        manager = battery;
        sync();
        battery.addEventListener("levelchange", sync);
        battery.addEventListener("chargingchange", sync);
      })
      .catch(() => {
        batteryLevel = null;
      });
    return () => {
      cancelled = true;
      manager = null;
    };
  });

  $effect(() => {
    if (typeof window === "undefined") return;
    hostOnline = window.navigator.onLine;
    const sync = () => {
      hostOnline = window.navigator.onLine;
    };
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  });

  $effect(() => {
    if (!authenticated || !showSystemMonitor) {
      statsState = { kind: "idle" };
      return;
    }
    const ctrl = createMenuBarStatsController((next) => { statsState = next; });
    ctrl.start();
    const onVis = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") ctrl.refresh();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    return () => {
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      ctrl.dispose();
    };
  });

  function handleChromeSelect(event: Event) {
    const value = (event.currentTarget as HTMLSelectElement).value;
    if (isChromeChoice(value)) {
      onChromeChange(value);
    }
  }
</script>

{#if authenticated && showSystemMonitor}
  <button
    type="button"
    class="status-telemetry-btn"
    data-status="telemetry"
    class:is-hidden={hiddenMenus.includes("telemetry")}
    aria-label="Host telemetry, open System Monitor"
    title={statsState.kind === "error" ? statsState.message : "Open System Monitor"}
    onclick={() => onOpenApp("processes", "Processes")}
  >
    {#if statsState.kind === "ready"}
      {formatMenuBarStatsSummary(statsState.stats)}
    {:else if statsState.kind === "error"}
      Metrics unavailable
    {:else}
      Metrics...
    {/if}
  </button>
{/if}

  {@render aiSlot?.()}

<select
  aria-label="Shell chrome"
  class="status-select"
  value={chromeChoice}
  onchange={handleChromeSelect}
>
  <option value="auto">Auto ({resolvedChrome})</option>
  {#each CHROME_PROFILES as p (p.id)}
    <option value={p.id}>{p.label}</option>
  {/each}
</select>
<button
  type="button"
  class="status-shell-btn"
  data-status="shell"
  class:is-hidden={hiddenMenus.includes("shell")}
  aria-label="Choose shell"
  onclick={(event) => onShellMenu(event)}
>
  {chromeChoice === "auto" ? "Auto" : (CHROME_PROFILES.find((p) => p.id === chromeChoice)?.label ?? chromeChoice)}
</button>

<button
  type="button"
  class="status-icon-btn"
  aria-label="Controls"
  title="Control Center"
  onclick={onControlCenter}
>
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
    <circle cx="15" cy="8" r="2.3" fill="currentColor" stroke="none" />
    <circle cx="9" cy="16" r="2.3" fill="currentColor" stroke="none" />
  </svg>
</button>

<span
  class="status-glyph"
  class:is-offline={!hostOnline}
  title={hostOnline ? "Host reachable" : "Host offline"}
  data-host-online={hostOnline ? "true" : "false"}
>
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2.8 8.5a14 14 0 0 1 18.4 0" />
    <path d="M5.7 12a10 10 0 0 1 12.6 0" />
    <path d="M8.6 15.4a5.6 5.6 0 0 1 6.8 0" />
    <circle cx="12" cy="18.8" r="1.1" fill="currentColor" stroke="none" />
  </svg>
</span>

{#if batteryPct !== null}
  <span
    class="status-battery"
    class:is-charging={batteryCharging}
    title={batteryCharging ? `Battery ${batteryPct}% (charging)` : `Battery ${batteryPct}%`}
    data-battery-pct={batteryPct}
  >
    <span class="battery-pct">{batteryPct}%</span>
    <span class="battery-shell">
      <span class="battery-fill" style:width={`${Math.max(6, batteryPct)}%`}></span>
    </span>
  </span>
{/if}

<button
  type="button"
  class="status-icon-btn"
  aria-label="Commands"
  title="Spotlight Search (Cmd+K)"
  onclick={onCommandPalette}
>
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-4-4" />
  </svg>
</button>

<button
  type="button"
  class="status-icon-btn"
  aria-label="Shortcuts"
  title="Keyboard Shortcuts (?)"
  onclick={onShortcuts}
>
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
  </svg>
</button>

{#if authenticated}
  <button
    type="button"
    class="status-signout-btn"
    aria-label="Sign out"
    disabled={signingOut}
    onclick={onSignOut}
  >
    {signingOut ? "Signing out..." : "Sign out"}
  </button>
{/if}

<button type="button" class="menubar-clock header-clock" aria-label="Notification Center"
  title="Notification Center" disabled={!authenticated} onclick={onNotifications}>
  <time datetime={clockNow.toISOString()}>{formattedClock}</time>
</button>

<style>
  /* A menu that does not fit is taken out of the flow but keeps its measured width, so the
     next measurement reaches the same verdict. display:none would report 0 and the group
     would come back on the following frame. */
  :global(.macos-menubar) .is-hidden {
    position: absolute;
    visibility: hidden;
    pointer-events: none;
  }

  :global(.macos-menubar) .status-icon-btn:focus-visible,
  :global(.macos-menubar) .status-signout-btn:focus-visible,
  :global(.macos-menubar) .status-select:focus-visible {
    outline: 2px solid var(--tint, var(--accent, #007aff));
    outline-offset: -1px;
  }

  :global(.macos-menubar) .status-select {
    min-height: 20px;
    height: 20px;
    padding: 0 6px;
    font-size: 11.5px;
    font-weight: 500;
    line-height: 1;
    color: inherit;
    background: transparent;
    border: 0;
    border-radius: 5px;
    cursor: default;
    -webkit-appearance: none;
    appearance: none;
  }

  :global(.macos-menubar) .status-select {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    overflow: hidden;
    clip-path: inset(50%);
    pointer-events: none;
  }

  :global(.macos-menubar) .status-shell-btn {
    min-height: 22px;
    height: 22px;
    padding: 0 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    font-size: 13px;
    font-weight: 500;
    line-height: 1;
  }

  :global(.macos-menubar) .status-shell-btn:hover,
  :global(.macos-menubar) .status-shell-btn:focus-visible {
    background: var(--fill, rgba(118, 118, 128, 0.16));
  }

  :global(.macos-menubar) .status-select:hover,
  :global(.macos-menubar) .status-select:focus-visible {
    background: var(--fill, rgba(118, 118, 128, 0.12));
  }

  :global(.macos-menubar) .status-select option {
    background: var(--elev, #ffffff);
    color: var(--label, #1c1c1e);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) :global(.macos-menubar) .status-select {
      background: transparent;
    }
    :global(:root:not([data-theme="light"])) :global(.macos-menubar) .status-select:hover,
    :global(:root:not([data-theme="light"])) :global(.macos-menubar) .status-select:focus-visible {
      background: var(--fill, rgba(120, 120, 128, 0.24));
    }
    :global(:root:not([data-theme="light"])) :global(.macos-menubar) .status-select option {
      background: var(--elev, #2c2c2e);
      color: var(--label, #ffffff);
    }
  }

  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-select {
    background: transparent;
  }

  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-select:hover,
  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-select:focus-visible {
    background: var(--fill, rgba(120, 120, 128, 0.24));
  }

  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-select option {
    background: var(--elev, #2c2c2e);
    color: var(--label, #ffffff);
  }

  :global(.macos-menubar) .status-icon-btn {
    min-height: 20px;
    height: 20px;
    min-width: 22px;
    padding: 0 4px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: inherit;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  :global(.macos-menubar) .status-icon-btn:hover {
    background: var(--fill, rgba(118, 118, 128, 0.12));
  }

  .status-glyph {
    display: inline-flex;
    align-items: center;
    color: inherit;
    opacity: 0.92;
  }

  .status-glyph.is-offline {
    opacity: 0.55;
    color: var(--label2, rgba(60, 60, 67, 0.6));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .status-glyph.is-offline {
      color: var(--label2, rgba(235, 235, 245, 0.6));
    }
  }

  :global(:root[data-theme="dark"]) .status-glyph.is-offline {
    color: var(--label2, rgba(235, 235, 245, 0.6));
  }

  .status-battery {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: inherit;
  }

  .status-battery.is-charging {
    color: #248a3d;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .status-battery.is-charging {
      color: #32d74b;
    }
  }

  :global(:root[data-theme="dark"]) .status-battery.is-charging {
    color: #32d74b;
  }

  .battery-shell {
    position: relative;
    display: inline-block;
    width: 23px;
    height: 11.5px;
    border-radius: 3px;
    border: 1px solid currentColor;
    opacity: 0.9;
  }

  .battery-shell::after {
    content: "";
    position: absolute;
    right: -3px;
    top: 3px;
    width: 1.5px;
    height: 4px;
    border-radius: 0 1px 1px 0;
    background: currentColor;
    opacity: 0.7;
  }

  .battery-fill {
    position: absolute;
    top: 1.5px;
    left: 1.5px;
    bottom: 1.5px;
    background: currentColor;
    border-radius: 1px;
    transition: width 240ms ease;
  }

  :global(.macos-menubar) .status-signout-btn {
    min-height: 19px;
    height: 19px;
    padding: 0 7px;
    border-radius: 5px;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 11.5px;
    font-weight: 500;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
    cursor: default;
  }

  :global(.macos-menubar) .status-signout-btn:hover:not(:disabled),
  :global(.macos-menubar) .status-signout-btn:focus-visible {
    background: var(--fill, rgba(118, 118, 128, 0.12));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) :global(.macos-menubar) .status-icon-btn:hover,
    :global(:root:not([data-theme="light"])) :global(.macos-menubar) .status-signout-btn:hover:not(:disabled),
    :global(:root:not([data-theme="light"])) :global(.macos-menubar) .status-signout-btn:focus-visible {
      background: var(--fill, rgba(120, 120, 128, 0.24));
    }
  }

  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-icon-btn:hover,
  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-signout-btn:hover:not(:disabled),
  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-signout-btn:focus-visible {
    background: var(--fill, rgba(120, 120, 128, 0.24));
  }

  :global(.macos-menubar) .menubar-clock.header-clock {
    background: transparent; border: none; min-height: 0; height: 100%;
    font-size: 12.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: inherit;
    padding: 0 2px;
    white-space: nowrap;
  }

  :global(.macos-menubar) .status-telemetry-btn {
    min-height: 20px;
    height: 20px;
    padding: 0 7px;
    border: 0;
    border-radius: 5px;
    background: var(--fill, rgba(118, 118, 128, 0.12));
    color: inherit;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
    cursor: pointer;
  }

  :global(.macos-menubar) .status-telemetry-btn:hover,
  :global(.macos-menubar) .status-telemetry-btn:focus-visible {
    background: var(--fill2, rgba(118, 118, 128, 0.22));
    outline: 2px solid var(--tint, var(--accent, #007aff));
    outline-offset: -1px;
  }

  @media (max-width: 52rem) {
    .status-telemetry-btn,
    .status-battery,
    .status-glyph {
      display: none;
    }
  }
</style>
