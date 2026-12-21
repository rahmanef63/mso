<script lang="ts">
  type BatteryLike = {
    readonly level: number;
    readonly charging: boolean;
    addEventListener: (type: "levelchange" | "chargingchange", handler: () => void) => void;
    removeEventListener: (type: "levelchange" | "chargingchange", handler: () => void) => void;
  };
  type BatteryCapableNavigator = Navigator & { getBattery?: () => Promise<BatteryLike> };

  let batteryLevel = $state<number | null>(null);
  let batteryCharging = $state(false);
  let hostOnline = $state(true);
  let batteryPct = $derived(batteryLevel === null ? null : Math.round(batteryLevel * 100));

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
        if (!cancelled) batteryLevel = null;
      });
    return () => {
      cancelled = true;
      manager?.removeEventListener("levelchange", sync);
      manager?.removeEventListener("chargingchange", sync);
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
</script>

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

<style>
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

  @media (max-width: 52rem) {
    .status-battery,
    .status-glyph {
      display: none;
    }
  }
</style>
