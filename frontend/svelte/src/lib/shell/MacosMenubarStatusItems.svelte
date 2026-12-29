<script lang="ts">
  import type { Snippet } from "svelte";
  import MacosMenubarDeviceStatus from "./MacosMenubarDeviceStatus.svelte";
  import { CHROME_PROFILES, isChromeChoice, type ChromeChoice, type ChromeProfile } from "./chrome-profile.ts";
  import {
    createMenuBarStatsController,
    formatMenuBarStatsSummary,
    type MenuBarStatsState,
  } from "./menubar-telemetry.ts";

  // Keep the status strip for live information and quick access to Search and Controls.
  // Account actions stay in MSO. View and Help collapse into that menu on narrow screens.
  let {
    authenticated,
    showSystemMonitor = false,
    hiddenMenus,
    chromeChoice,
    resolvedChrome,
    onOpenApp,
    onChromeChange,
    onControlCenter,
    onCommandPalette,
    onNotifications,
    aiSlot,
  }: {
    authenticated: boolean;
    showSystemMonitor?: boolean;
    hiddenMenus: readonly string[];
    chromeChoice: ChromeChoice;
    resolvedChrome: ChromeProfile;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onChromeChange: (choice: ChromeChoice) => void;
    onControlCenter: () => void;
    onCommandPalette: () => void;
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

  let clockNow = $state(new Date());
  let statsState = $state<MenuBarStatsState>({ kind: "idle" });

  let formattedClock = $derived(formatMacClock(clockNow));
  let telemetry = $derived(statsState.kind === "ready"
    ? formatMenuBarStatsSummary(statsState.stats)
    : statsState.kind === "error" ? "Metrics unavailable" : "Metrics...");

  $effect(() => {
    const timer = setInterval(() => {
      clockNow = new Date();
    }, 30_000);
    return () => clearInterval(timer);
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
    aria-label={`${telemetry}, open System Monitor`}
    title={statsState.kind === "error" ? statsState.message : "Open System Monitor"}
    onclick={() => onOpenApp("processes", "Processes")}
  >
    {telemetry}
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

<MacosMenubarDeviceStatus />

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

<button type="button" class="menubar-clock header-clock" aria-label={`${formattedClock}, Notification Center`}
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

  :global(.macos-menubar) .status-select:focus-visible {
    clip-path: none;
    width: auto;
    height: 100%;
    right: 0;
    color: var(--text);
    background-color: var(--panel-solid);
    z-index: 1;
    pointer-events: auto;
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

  :global(:root[data-theme="dark"]) :global(.macos-menubar) .status-icon-btn:hover {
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

  /* Match the normal button selector. Compact bars reserve no slot for telemetry. */
  @media (max-width: 52rem) {
    :global(.macos-menubar) .status-telemetry-btn {
      display: none;
      visibility: hidden;
    }
  }
</style>
