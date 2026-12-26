<script lang="ts">
  import {
    createMenuBarAiUsageController,
    summarizeAiUsagePill,
    type MenuBarAiUsageState,
  } from "./menubar-ai-usage.ts";

  // AI provider quota pill and popover in the macOS menu bar (Owner only). The menu bar owns
  // whether the popover is open, so it can close it when a menu opens, on Escape and on an
  // outside click; this component owns the quota polling while it is mounted.
  let {
    open = $bindable(false),
    triggerEl = $bindable(null),
    onToggle,
  }: {
    open?: boolean;
    triggerEl?: HTMLButtonElement | null;
    onToggle: () => void;
  } = $props();

  let aiUsageState = $state<MenuBarAiUsageState>({ kind: "idle" });
  let aiCtrl: ReturnType<typeof createMenuBarAiUsageController> | null = null;

  let aiPill = $derived.by(() => {
    if (aiUsageState.kind === "ready") return summarizeAiUsagePill(aiUsageState.snapshot);
    if (aiUsageState.kind === "loading") return { text: "AI ...", tone: "muted" as const };
    if (aiUsageState.kind === "error") return { text: "AI err", tone: "warn" as const };
    return { text: "AI", tone: "muted" as const };
  });

  $effect(() => {
    const ctrl = createMenuBarAiUsageController((next) => { aiUsageState = next; });
    aiCtrl = ctrl;
    ctrl.start();
    const onVis = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") ctrl.refresh();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVis);
    return () => {
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
      ctrl.dispose();
      if (aiCtrl === ctrl) aiCtrl = null;
    };
  });

  function formatResetHint(iso: string | null): string | null {
    if (!iso) return null;
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return null;
    const diffMin = Math.round((ms - Date.now()) / 60_000);
    if (diffMin <= 0) return "Resets soon";
    if (diffMin < 60) return `Resets in ${diffMin}m`;
    const hrs = Math.floor(diffMin / 60);
    const mins = diffMin % 60;
    return mins > 0 ? `Resets in ${hrs}h ${mins}m` : `Resets in ${hrs}h`;
  }
</script>

  <div class="ai-usage-anchor">
    <button
      type="button"
      class="status-ai-pill"
      class:open={open}
      bind:this={triggerEl}
      aria-label={`${aiPill.text}, AI provider quota monitor`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onclick={onToggle}
    >
      <span class={`ai-tone-dot tone-${aiPill.tone}`} aria-hidden="true"></span>
      <span>{aiPill.text}</span>
    </button>

    {#if open}
      <div class="ai-usage-popover" role="dialog" tabindex="-1" aria-label="AI provider quotas">
        <div class="ai-usage-head">
          <strong>AI Provider Quotas</strong>
          <button
            type="button"
            class="ai-usage-refresh"
            disabled={aiUsageState.kind === "loading" || (aiUsageState.kind === "ready" && aiUsageState.refreshing)}
            onclick={() => aiCtrl?.refresh()}
          >
            {aiUsageState.kind === "loading" || (aiUsageState.kind === "ready" && aiUsageState.refreshing) ? "Refreshing..." : "Refresh"}
          </button>
        </div>
        {#if aiUsageState.kind === "loading"}
          <p class="ai-usage-note">Checking local provider sessions...</p>
        {:else if aiUsageState.kind === "error"}
          <p class="ai-usage-error" role="alert">{aiUsageState.message}</p>
        {:else if aiUsageState.kind === "ready"}
          {#if !aiUsageState.snapshot.enabled}
            <p class="ai-usage-note">Disabled on this host (OS_AI_USAGE_MONITOR=0).</p>
          {:else}
            <div class="ai-usage-list">
              {#each aiUsageState.snapshot.providers as provider (provider.id)}
                <div class="ai-provider-row">
                  <div class="ai-provider-top">
                    <span class="ai-provider-name">{provider.label}</span>
                    {#if provider.plan}
                      <span class="ai-provider-plan">{provider.plan}</span>
                    {/if}
                    <span class={`ai-provider-status status-${provider.status}`}>
                      {provider.status === "ok" ? "Active" : provider.status === "sign-in" ? "Sign in" : "Unavailable"}
                    </span>
                  </div>
                  {#if provider.windows.length > 0}
                    <div class="ai-windows">
                      {#each provider.windows as win (win.label)}
                        {@const pct = win.usedPct ?? 0}
                        {@const hint = formatResetHint(win.resetsAt)}
                        <div class="ai-window-row">
                          <div class="ai-window-meta">
                            <span>{win.label}</span>
                            <span class="ai-window-pct">{win.usedPct !== null ? `${pct}% used` : "Unknown"}</span>
                          </div>
                          <div class="ai-bar-track" aria-hidden="true">
                            <span
                              class="ai-bar-fill"
                              class:warn={pct >= 75 && pct < 90}
                              class:danger={pct >= 90}
                              style:width={`${pct}%`}
                            ></span>
                          </div>
                          {#if hint}
                            <span class="ai-window-reset">{hint}</span>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  {:else if provider.note}
                    <p class="ai-provider-note">{provider.note}</p>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  </div>

<style>
  .ai-usage-anchor {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  :global(.macos-menubar) .status-ai-pill {
    min-height: 20px;
    height: 20px;
    padding: 0 8px;
    border: 0.5px solid var(--border, rgba(60, 60, 67, 0.2));
    border-radius: 999px;
    background: var(--fill, rgba(118, 118, 128, 0.14));
    color: inherit;
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
    cursor: pointer;
  }

  :global(.macos-menubar) .status-ai-pill:hover,
  :global(.macos-menubar) .status-ai-pill.open,
  :global(.macos-menubar) .status-ai-pill:focus-visible {
    background: var(--fill2, rgba(118, 118, 128, 0.24));
    outline: 2px solid var(--tint, var(--accent, #007aff));
    outline-offset: -1px;
  }

  .ai-tone-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--muted, #52525b);
  }

  .ai-tone-dot.tone-ok { background: var(--ok, #166534); }
  .ai-tone-dot.tone-warn { background: var(--warn, #92400e); }
  .ai-tone-dot.tone-danger { background: var(--danger, #d70015); }

  .ai-usage-popover {
    position: absolute;
    top: 24px;
    right: 0;
    z-index: 30;
    width: min(300px, calc(100vw - 16px));
    padding: 10px;
    border-radius: 10px;
    background: var(--panel-solid, #ffffff);
    color: var(--text, #1c1c1e);
    border: 1px solid var(--border, rgba(60, 60, 67, 0.16));
    box-shadow: var(--shadow-pop);
    display: grid;
    gap: 8px;
    white-space: normal;
  }

  .ai-usage-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }

  .ai-usage-refresh {
    min-height: 24px;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid var(--border, rgba(60, 60, 67, 0.2));
    background: var(--surface, #f2f2f7);
    color: var(--text, #1c1c1e);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .ai-usage-refresh:disabled {
    opacity: 0.55;
    cursor: default;
  }

  .ai-usage-list {
    display: grid;
    gap: 8px;
  }

  .ai-provider-row {
    display: grid;
    gap: 4px;
    padding-top: 6px;
    border-top: 1px solid var(--border, rgba(60, 60, 67, 0.14));
  }

  .ai-provider-row:first-child {
    padding-top: 0;
    border-top: 0;
  }

  .ai-provider-top {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }

  .ai-provider-name {
    font-weight: 600;
  }

  .ai-provider-plan {
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--surface, #f2f2f7);
    color: var(--muted, #52525b);
  }

  .ai-provider-status {
    margin-left: auto;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--muted, #52525b);
  }

  .ai-provider-status.status-ok { color: var(--ok, #166534); }
  .ai-provider-status.status-unavailable { color: var(--warn, #92400e); }

  .ai-windows {
    display: grid;
    gap: 5px;
  }

  .ai-window-row {
    display: grid;
    gap: 2px;
  }

  .ai-window-meta {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--muted, #52525b);
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  .ai-bar-track {
    height: 5px;
    border-radius: 999px;
    background: var(--surface, #f2f2f7);
    overflow: hidden;
  }

  .ai-bar-fill {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: var(--accent, #1f6df0);
  }

  .ai-bar-fill.warn { background: var(--warn, #92400e); }
  .ai-bar-fill.danger { background: var(--danger, #d70015); }

  .ai-window-reset,
  .ai-provider-note,
  .ai-usage-note {
    margin: 0;
    font-size: 11px;
    color: var(--muted, #52525b);
  }

  .ai-usage-error {
    margin: 0;
    font-size: 11.5px;
    color: var(--danger, #d70015);
  }
</style>
