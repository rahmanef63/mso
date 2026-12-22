<script lang="ts">
  import type { Component } from "svelte";
  import SettingsApp from "../../src/lib/settings/SettingsApp.svelte";
  import SystemSection from "../../src/lib/settings/SystemSection.svelte";
  import AiModelsSection from "../../src/lib/settings/AiModelsSection.svelte";
  import MemorySection from "../../src/lib/settings/MemorySection.svelte";
  import McpSection from "../../src/lib/settings/McpSection.svelte";
  import ProjectMcpCard from "../../src/lib/settings/ProjectMcpCard.svelte";
  import ComposioSessionPanel from "../../src/lib/integrations/ComposioSessionPanel.svelte";
  import IntegrationProviderDetail from "../../src/lib/integrations/IntegrationProviderDetail.svelte";
  import LoginForm from "../../src/lib/LoginForm.svelte";

  // Test-only harness: mounts one real component picked by ?c=. The browser test
  // answers every /api request through page.route.
  const sections: Record<string, Component<any>> = {
    settings: SettingsApp, system: SystemSection, models: AiModelsSection, memory: MemorySection,
    mcp: McpSection, "project-mcp": ProjectMcpCard, composio: ComposioSessionPanel,
    provider: IntegrationProviderDetail, login: LoginForm,
  };
  const Picked = sections[new URLSearchParams(location.search).get("c") ?? ""];
  let changed = $state("");
  const onChanged = (message: string) => { changed = message; };
  const props = JSON.parse(new URLSearchParams(location.search).get("props") ?? "{}");
</script>

<div data-testid="host"><Picked role="owner" {onChanged} {...props} /></div>
<output data-testid="changed">{changed}</output>
