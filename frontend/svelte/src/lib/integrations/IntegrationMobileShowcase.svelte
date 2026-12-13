<script lang="ts">
  import { providerTone, type IntegrationProviderCard } from "./integrations-catalog.ts";
  import ProviderLogo from "./ProviderLogo.svelte";

  let {
    cards,
    totalProviders,
    onOpenProvider,
    onSeeAll,
  }: {
    cards: IntegrationProviderCard[];
    totalProviders: number;
    onOpenProvider: (providerId: string) => void;
    onSeeAll: () => void;
  } = $props();
</script>

{#if cards.length > 0}
  <section class="int-mobile-showcase" aria-labelledby="int-mobile-apps-heading">
    <div class="int-mobile-showcase-head">
      <h3 id="int-mobile-apps-heading">Apps</h3>
      {#if totalProviders > 0}
        <button type="button" class="int-mobile-see-all" onclick={onSeeAll}>See all</button>
      {/if}
    </div>
    <ul class="int-mobile-tiles" aria-label="Featured apps">
      {#each cards as card (card.id)}
        <li class="int-mobile-tile">
          <button
            type="button"
            class="int-mobile-tile-btn"
            aria-label={`${card.title}${card.connected > 0 ? ", connected" : ""}`}
            onclick={() => onOpenProvider(card.id)}
          >
            <span class="int-mobile-tile-icon">
              <ProviderLogo providerId={card.id} label={card.title} size="lg" />
              {#if card.connected > 0}
                <span class="int-mobile-tile-badge" data-tone={providerTone(card)} aria-hidden="true">
                  <svg viewBox="0 0 16 16" fill="none" width="10" height="10" focusable="false">
                    <path
                      d="M3.5 8.2 6.5 11.2 12.5 5"
                      stroke="currentColor"
                      stroke-width="2.1"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </span>
              {/if}
            </span>
            <span class="int-mobile-tile-name">{card.title}</span>
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}
