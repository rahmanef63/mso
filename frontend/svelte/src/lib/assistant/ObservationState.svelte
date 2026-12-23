<script lang="ts">
  import { statusLabels } from "./assistant-observations";
  let { status }: { status: keyof typeof statusLabels } = $props();
</script>

<span data-state={status}>
  <span aria-hidden="true">{status === "completed" ? "✓" : status === "failed" || status === "blocked" ? "!" : "●"}</span>
  {statusLabels[status]}
</span>

<style>
  [data-state] { display: inline-flex; gap: 0.35em; align-items: center; font-weight: 550; font-size: 0.93em; color: var(--muted); }
  [data-state="completed"] { color: var(--ok); }
  [data-state="running"], [data-state="partial"], [data-state="pending"] { color: var(--warn); }
  [data-state="failed"], [data-state="blocked"] { color: var(--danger); }
  [aria-hidden] { font-size: 0.8em; }
</style>
