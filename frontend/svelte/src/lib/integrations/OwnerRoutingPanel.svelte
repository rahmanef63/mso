<script lang="ts">
  import type { IntegrationsSnapshot } from "./integrations-api.ts";
  import OwnerSettings from "./OwnerSettings.svelte";
  import FolderRouting from "./FolderRouting.svelte";
  import IntegrationVariables from "./IntegrationVariables.svelte";

  // The "Owner and routing" section: settings for the owner on screen, folder routes
  // and integration variables. Each part reports its own result.
  let {
    snapshot,
    onChanged,
    onOwnerChanged,
  }: {
    snapshot: IntegrationsSnapshot;
    onChanged: (message: string, owner?: string) => void;
    onOwnerChanged: (message: string, nextOwner: string | null, originalOwner: string) => void;
  } = $props();

  let profile = $derived(snapshot.users.find((user) => user.id === snapshot.user) ?? null);
  let owner = $derived(snapshot.user);
</script>

<div class="owner-routing">
  {#if profile && owner}
    <OwnerSettings {profile} {onOwnerChanged} />
    <FolderRouting
      {owner}
      connections={snapshot.connections}
      bindings={snapshot.bindings ?? []}
      onChanged={(message) => onChanged(message, owner)}
    />
    <IntegrationVariables
      {owner}
      connections={snapshot.connections}
      variables={snapshot.variables ?? {}}
      onChanged={(message) => onChanged(message, owner)}
    />
  {:else}
    <p class="int-hint">Choose or create a credential owner first.</p>
  {/if}
</div>

<style>
  .owner-routing {
    display: grid;
    gap: 1.5rem;
    padding: 0.25rem 0;
  }
</style>
