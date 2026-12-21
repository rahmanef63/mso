<script lang="ts">
  import SecretRevealField from "./SecretRevealField.svelte";
  import type { IntegrationConnectionSummary, StoredSecretField } from "./integrations-schema.ts";
  import { revealStoredField } from "./integrations-workspace-api.ts";

  let { row, field }: { row: IntegrationConnectionSummary; field: StoredSecretField } = $props();
</script>

<SecretRevealField label={field.label} owner={row.label} read={(signal) => revealStoredField(row, field.key, signal)} />
