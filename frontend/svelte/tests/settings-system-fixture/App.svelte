<script lang="ts">
  import SystemSection from "../../src/lib/settings/SystemSection.svelte";

  // Test-only harness: the real Settings System section, destroyed and recreated
  // with a keyed block to simulate a Settings remount. All host calls are answered
  // by the synthetic fetch installed in main.ts; no updater exists here.
  let generation = $state(0);
</script>

<button type="button" data-testid="remount" onclick={() => (generation += 1)}>Remount</button>
<div data-testid="host">
  {#key generation}
    <SystemSection role="owner" />
  {/key}
</div>
