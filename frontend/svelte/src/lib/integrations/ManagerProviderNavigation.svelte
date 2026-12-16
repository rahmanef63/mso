<script lang="ts">
  import IntegrationProviderNavItem from "./IntegrationProviderNavItem.svelte";

  type Provider = {
    id: string;
    title: string;
    count: number;
    image?: string;
    tile?: string;
    path: string;
  };

  let {
    providers,
    onSelect,
  }: {
    providers: Provider[];
    onSelect: (id: string) => void;
  } = $props();

  let activeId = $state<string | null>(null);
  let query = $state("");

  export function select(id: string | null) {
    activeId = id;
  }

  export function filter(value: string) {
    query = value;
  }
</script>

{#each providers as provider (provider.id)}
  <IntegrationProviderNavItem
    title={provider.title}
    active={activeId === provider.id}
    pressed={activeId === provider.id}
    hidden={!(provider.title + " " + provider.id).toLowerCase().includes(query)}
    buttonClass="integration-nav-item"
    onSelect={() => onSelect(provider.id)}
  >
    {#snippet mark()}
      <span
        class="provider-mark"
        aria-hidden="true"
        style:background-color={provider.tile}
        style:border-color={provider.tile ? "transparent" : undefined}
      >
        {#if provider.image}
          <img
            src={provider.image}
            alt=""
            draggable="false"
            decoding="async"
            style:width={provider.tile ? "78%" : "var(--icon-size)"}
            style:height={provider.tile ? "78%" : "var(--icon-size)"}
          />
        {:else}
          <svg viewBox="0 0 24 24" focusable="false"><path d={provider.path} /></svg>
        {/if}
      </span>
    {/snippet}
    {#snippet badge()}
      {#if provider.count > 0}<span class="provider-count" aria-hidden="true">{provider.count}</span>{/if}
    {/snippet}
  </IntegrationProviderNavItem>
{/each}
