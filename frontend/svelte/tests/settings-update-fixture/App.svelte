<script lang="ts">
  import "../../src/styles.css";
  import "../../src/lib/settings/SettingsApp.css";
  import SoftwareUpdateCard from "../../src/lib/settings/SoftwareUpdateCard.svelte";

  // Test-only harness: the real Settings card, rendered with the synthetic host
  // status prepared in main.ts. No real service, network or updater is involved.
  let { role = "owner" }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  type Call = { method: string; url: string };
  const globalCalls = globalThis as unknown as { __msoFixtureCalls?: Call[] };
  let calls = $state<Call[]>([]);

  $effect(() => {
    const timer = setInterval(() => {
      calls = [...(globalCalls.__msoFixtureCalls ?? [])];
    }, 100);
    return () => clearInterval(timer);
  });
</script>

<div hidden data-testid="calls">{JSON.stringify(calls)}</div>
<div class="detail-body" data-testid="card">
  <SoftwareUpdateCard {role} />
</div>
