<script lang="ts">
  import type { ModularFeatureSummary } from "./catalog-api.ts";
  import { featureHeading, formatIntegrity } from "./catalog-model.ts";
  import CatalogDialog from "./CatalogDialog.svelte";

  let {
    feature,
    onClose,
  }: { feature: ModularFeatureSummary | null; onClose: () => void } = $props();
</script>

{#if feature}
  {@const digest = formatIntegrity(feature.integrity)}
  <CatalogDialog title={featureHeading(feature)} {onClose}>
    {#if feature.description}<p>{feature.description}</p>{/if}
    <dl>
      <div><dt>Package ID</dt><dd><code>{feature.id}</code></dd></div>
      <div><dt>Version</dt><dd>{feature.version}</dd></div>
      <div><dt>Minimum role</dt><dd>{feature.minRole ?? "owner"}</dd></div>
      <div><dt>Entry point</dt><dd><code>{feature.entry ?? "Not published"}</code></dd></div>
      <div><dt>Updated</dt><dd>{feature.updatedAt ?? "Unknown"}</dd></div>
      <div>
        <dt>Integrity</dt>
        <dd>
          {#if digest}
            <code>{feature.integrity}</code>
          {:else}
            <span class="missing">No digest published</span>
          {/if}
        </dd>
      </div>
    </dl>
    <h4>Updating the package</h4>
    <p>
      Repack the feature under <code>~/.mso/features</code> with <code>bun run feature:pack</code>,
      then refresh Extensions to read the new manifest.
    </p>
  </CatalogDialog>
{/if}

<style>
  .missing { color: var(--warn); }
</style>
