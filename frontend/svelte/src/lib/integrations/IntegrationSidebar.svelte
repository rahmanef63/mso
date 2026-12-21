<script lang="ts">
  import type { IntegrationProviderCard } from "./integrations-catalog.ts";
  import type { IntegrationsRoute, IntegrationsSection } from "./integrations-view-state.ts";
  import ProviderLogo from "./ProviderLogo.svelte";
  import IntegrationProviderNavItem from "./IntegrationProviderNavItem.svelte";

  let {
    route,
    connectedCards,
    totalProviders,
    hasComposio,
    activeUserLabel,
    onSelectSection,
    onSelectProvider,
  }: {
    route: IntegrationsRoute;
    connectedCards: IntegrationProviderCard[];
    totalProviders: number;
    hasComposio: boolean;
    activeUserLabel: string;
    onSelectSection: (section: IntegrationsSection) => void;
    onSelectProvider: (providerId: string) => void;
  } = $props();

  let appsOpen = $state(false);

  let tool = $derived(route.kind === "section" && route.section !== "apps" && route.section !== "connected"
    ? route.section : "");

  function isSection(section: IntegrationsSection): boolean {
    return route.kind === "section" && route.section === section;
  }
</script>

<nav class="int-sidebar" aria-label="Connections navigation">
  <div class="int-sidebar-sticky">
  <p class="int-sidebar-head">Connections</p>

  <div class="int-nav">
    <button
      type="button"
      class="int-nav-btn"
      aria-current={isSection("apps") ? "page" : undefined}
      onclick={() => onSelectSection("apps")}
    >
      <span class="int-nav-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" focusable="false">
          <path d="M4 4h6v6H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          <path d="M14 4h6v6h-6z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          <path d="M4 14h6v6H4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
          <path d="M14 14h6v6h-6z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
        </svg>
      </span>
      <span>Apps</span>
      {#if totalProviders > 0}<span class="int-nav-badge" aria-hidden="true">{totalProviders}</span>{/if}
    </button>

    <button
      type="button"
      class="int-nav-btn"
      aria-current={isSection("connected") ? "page" : undefined}
      onclick={() => onSelectSection("connected")}
    >
      <span class="int-nav-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" focusable="false">
          <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" stroke="currentColor" stroke-width="1.6" />
          <path d="m8.5 12.5 2.5 2.5 4.5-5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
      <span>Connected</span>
      <span class="int-nav-badge" aria-hidden="true">{connectedCards.length}</span>
    </button>

    <button
      type="button"
      class="int-nav-btn int-nav-tool"
      aria-current={isSection("owner") ? "page" : undefined}
      onclick={() => onSelectSection("owner")}
    >
      <span class="int-nav-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" focusable="false">
          <circle cx="12" cy="8" r="3.5" stroke="currentColor" stroke-width="1.6" />
          <path d="M5 19.5c1.2-3.2 3.8-5 7-5s5.8 1.8 7 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        </svg>
      </span>
      <span>Owner and routing</span>
    </button>

    <button
      type="button"
      class="int-nav-btn int-nav-tool"
      aria-current={isSection("demo") ? "page" : undefined}
      onclick={() => onSelectSection("demo")}
    >
      <span class="int-nav-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" focusable="false">
          <rect x="5" y="10.5" width="14" height="9" rx="2" stroke="currentColor" stroke-width="1.6" />
          <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
        </svg>
      </span>
      <span>Demo logins</span>
    </button>

    <button
      type="button"
      class="int-nav-btn int-nav-tool"
      aria-current={isSection("transfer") ? "page" : undefined}
      onclick={() => onSelectSection("transfer")}
    >
      <span class="int-nav-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" focusable="false">
          <path d="M4 8h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          <path d="m13 5 3 3-3 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M20 16H8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          <path d="m11 13-3 3 3 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
      <span>Transfer</span>
    </button>

    <button
      type="button"
      class="int-nav-btn int-nav-tool"
      aria-current={isSection("snapshots") ? "page" : undefined}
      onclick={() => onSelectSection("snapshots")}
    >
      <span class="int-nav-icon" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" focusable="false">
          <ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" stroke="currentColor" stroke-width="1.6" />
          <path d="M4.5 5.5v6c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-6" stroke="currentColor" stroke-width="1.6" />
          <path d="M4.5 11.5v6c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8v-6" stroke="currentColor" stroke-width="1.6" />
        </svg>
      </span>
      <span>Convex snapshots</span>
    </button>

    {#if hasComposio}
      <button
        type="button"
        class="int-nav-btn int-nav-tool"
        aria-current={isSection("composio") ? "page" : undefined}
        onclick={() => onSelectSection("composio")}
      >
        <span class="int-nav-icon" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" focusable="false">
            <path d="M10.5 13.5a4.5 4.5 0 0 0 6.36 0l2.03-2.03a4.5 4.5 0 0 0-6.36-6.36l-1 1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            <path d="M13.5 10.5a4.5 4.5 0 0 0-6.36 0L5.11 12.53a4.5 4.5 0 0 0 6.36 6.36l1-1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <span>Composio sessions</span>
      </button>
    {/if}
    <label class="int-tools-picker">
      <span class="sr-only">Integration tools</span>
      <select value={tool} onchange={(event) => {
        const value = event.currentTarget.value;
        if (value === "owner" || value === "demo" || value === "transfer" || value === "snapshots" || value === "composio") onSelectSection(value);
      }}>
        <option value="" disabled>Tools</option>
        <option value="owner">Owner and routing</option>
        <option value="demo">Demo logins</option>
        <option value="transfer">Transfer</option>
        <option value="snapshots">Convex snapshots</option>
        {#if hasComposio}<option value="composio">Composio sessions</option>{/if}
      </select>
    </label>
  </div>

  <div class="int-your-apps" data-open={appsOpen ? "true" : "false"}>
    <p class="int-your-apps-label">Your apps</p>

    <button
      type="button"
      class="int-your-apps-toggle"
      aria-expanded={appsOpen}
      onclick={() => { appsOpen = !appsOpen; }}
    >
      Your apps ({connectedCards.length})
    </button>

    {#if connectedCards.length === 0}
      <p class="int-your-apps-empty">No connected apps for {activeUserLabel} yet.</p>
    {:else}
      <ul class="int-your-apps-list" aria-label="Your apps">
        {#each connectedCards as card (card.id)}
          <li>
            <IntegrationProviderNavItem
              title={card.title}
              active={route.kind === "provider" && route.providerId === card.id}
              buttonClass="int-your-app-btn"
              labelClass="int-your-app-name"
              onSelect={() => { appsOpen = false; onSelectProvider(card.id); }}
            >
              {#snippet mark()}
                <ProviderLogo providerId={card.id} label={card.title} size="sm" />
              {/snippet}
              {#snippet badge()}
                {#if card.missing.length > 0}
                  <span class="int-your-app-warn" aria-label="Missing fields" title={`Missing: ${card.missing.join(", ")}`}></span>
                {/if}
              {/snippet}
            </IntegrationProviderNavItem>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  </div>
</nav>
