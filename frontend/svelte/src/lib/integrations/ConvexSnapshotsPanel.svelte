<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { getWinState, setWinState } from "../shell/window-feature-state.ts";
  import { executeSnapshot, readSnapshotSources, validateSnapshot, validateSnapshotList,
    type SnapshotJob, type SnapshotList } from "./convex-snapshots-api.ts";
  import type { IntegrationConnectionSummary, IntegrationUserProfile } from "./integrations-api.ts";
  import ConvexSnapshotRestore from "./ConvexSnapshotRestore.svelte";
  import "./convex-snapshots.css";

  let { users, initialUser, winId, onClose }: { users: IntegrationUserProfile[]; initialUser: string | null; winId?: string; onClose: () => void } = $props();
  const saved = untrack(() => getWinState(winId, "integrations.snapshot.source", { user: initialUser ?? users[0]?.id ?? "", source: "", deployment: "", snapshotId: "" }));
  let user = $state(saved.user), source = $state(saved.source), deployment = $state(saved.deployment), snapshotId = $state(saved.snapshotId);
  let connections = $state<IntegrationConnectionSummary[]>([]), records = $state<SnapshotList>({ snapshots: [], imports: [] });
  let deployKeyOnly = $state<IntegrationConnectionSummary[]>([]);
  let busy = $state(false), error = $state(""), notice = $state(""), refreshVersion = $state(0);
  let restoreBusy = $state(false);
  let active: AbortController | undefined, generation = 0, lastUser = saved.user;
  const snapshot = $derived(records.snapshots.find(item => item.id === snapshotId) ?? null);
  const persist = () => setWinState(winId, "integrations.snapshot.source", { user, source, deployment, snapshotId });

  async function initialize(current: string) {
    active?.abort(); const controller = active = new AbortController(), run = ++generation;
    const preferred = lastUser === current ? source : "";
    if (lastUser !== current) { deployment = ""; snapshotId = ""; }
    lastUser = current; connections = []; deployKeyOnly = []; records = { snapshots: [], imports: [] }; error = ""; notice = ""; busy = true;
    try {
      const sources = await readSnapshotSources(current, controller.signal);
      if (run !== generation || controller.signal.aborted) return;
      const rows = sources.eligible;
      deployKeyOnly = sources.deployKeyOnly;
      connections = rows; source = rows.some(row => row.id === preferred) ? preferred : rows[0]?.id ?? "";
      if (source) {
        const data = validateSnapshotList(await executeSnapshot({ user: current, connection: source }, "convex.snapshot.list", {}, controller.signal));
        if (run !== generation || controller.signal.aborted) return;
        records = data;
        if (!data.snapshots.some(item => item.id === snapshotId)) {
          const recovery = data.imports.find(item => ["unknown", "committing", "in_progress"].includes(item.phase)) ?? data.imports[0];
          snapshotId = data.snapshots.find(item => item.id === recovery?.snapshotId)?.id ?? data.snapshots[0]?.id ?? "";
        }
      }
    } catch (cause) { if (run === generation && !controller.signal.aborted) error = cause instanceof Error ? cause.message : "Could not load saved snapshots."; }
    finally { if (run === generation) busy = false; }
  }

  async function exportSource(event: SubmitEvent) {
    event.preventDefault(); if (busy || !source || !deployment.trim()) return;
    const run = generation, current = user, controller = active = new AbortController(); busy = true; error = ""; notice = "";
    try {
      const exported = validateSnapshot(await executeSnapshot({ user: current, connection: source }, "convex.snapshot.export", { deploymentName: deployment.trim() }, controller.signal));
      const data = validateSnapshotList(await executeSnapshot({ user: current, connection: source }, "convex.snapshot.list", {}, controller.signal));
      if (run !== generation || controller.signal.aborted) return;
      records = data; snapshotId = exported.id; notice = "Source snapshot saved. Review its counts before preparing the destination.";
    } catch (cause) {
      if (run === generation && !controller.signal.aborted) error = (cause instanceof Error ? cause.message : "Export did not finish.") + " Refresh saved snapshots to recover any completed export.";
    } finally { if (run === generation) busy = false; }
  }

  function updateJob(job: SnapshotJob) { records = { ...records, imports: [job, ...records.imports.filter(item => item.id !== job.id)] }; }
  $effect(() => { void refreshVersion; const current = user; untrack(() => { void initialize(current); }); return () => { generation++; active?.abort(); }; });
  $effect(() => { persist(); });
  onDestroy(() => { generation++; active?.abort(); });
</script>

<section class="snapshot-panel" aria-labelledby="snapshot-heading" aria-busy={busy || restoreBusy}>
  <header class="snapshot-header">
    <div><h3 id="snapshot-heading">Convex snapshots</h3><p>Copy a deployment into an empty destination and compare the result.</p></div>
    <button type="button" onclick={onClose}>Close snapshots</button>
  </header>
  <div class="snapshot-fields">
    <label for="snapshot-owner">Credential owner</label>
    <select id="snapshot-owner" bind:value={user}>{#each users as row (row.id)}<option value={row.id}>{row.label}</option>{/each}</select>
    <button type="button" disabled={busy || restoreBusy} onclick={() => refreshVersion++}>Refresh saved snapshots</button>
  </div>
  {#if busy}<p role="status">Loading or saving snapshot data. Completed work remains available after reopening this panel.</p>{/if}
  {#if error}<p class="snapshot-error" role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#if !busy && !error && !connections.length}
    {#if deployKeyOnly.length}
      <div class="snapshot-empty" role="status">
        <p><strong>Convex snapshots need a management credential.</strong> This owner has
          {deployKeyOnly.length === 1 ? "a connection" : `${deployKeyOnly.length} connections`} saved with a deployment key
          ({deployKeyOnly.map((row) => row.label).join(", ")}). A deployment key can deploy a project but cannot create the
          ephemeral deploy key that export and import use, so it is not offered as a source.</p>
        <p>Next: in Integrations, add a Convex Cloud <strong>team access token</strong> (or a legacy personal access token) for
          this owner, then reopen Convex snapshots. Team Settings → Access Tokens creates one with the least permissions.</p>
      </div>
    {:else}
      <p>No Convex Cloud management connections are available for this owner. Add a direct team-token or legacy personal-token connection in Integrations.</p>
    {/if}
  {/if}
  {#if connections.length || records.snapshots.length || snapshot}
  <div class="snapshot-columns">
    <fieldset disabled={busy || restoreBusy || !connections.length}>
      <legend>Source export</legend>
      <form onsubmit={exportSource}>
        <label for="snapshot-source">Source connection</label>
        <select id="snapshot-source" bind:value={source}>{#each connections as row (row.id)}<option value={row.id}>{row.label} ({row.id})</option>{/each}</select>
        <label for="snapshot-source-name">Source deployment</label>
        <input id="snapshot-source-name" bind:value={deployment} required maxlength="63" autocomplete="off" placeholder="deployment-name" />
        <button type="submit" class:primary={!snapshot} disabled={!source || !deployment.trim()}>Export source snapshot</button>
      </form>
      <p>Exports include component tables and file storage. Archive contents stay private on the MSO host.</p>
    </fieldset>
    <div>
      <label for="snapshot-archive">Saved snapshot</label>
      <select id="snapshot-archive" bind:value={snapshotId} disabled={busy || restoreBusy || !records.snapshots.length}>
        {#if !records.snapshots.length}<option value="">No saved snapshots</option>{/if}
        {#each records.snapshots as item (item.id)}<option value={item.id}>{item.deploymentName} · {item.inventory.rows} documents · {item.createdAt}</option>{/each}
      </select>
      {#if snapshot}
        <p><strong>{snapshot.deploymentName}</strong>: {snapshot.inventory.tables.length} table{snapshot.inventory.tables.length === 1 ? "" : "s"}, {snapshot.inventory.rows} documents, {snapshot.inventory.files} file{snapshot.inventory.files === 1 ? "" : "s"}.</p>
        <details><summary>Table counts</summary><ul class="snapshot-tables">{#each snapshot.inventory.tables as table (table.name)}<li><span>{table.name}</span><strong>{table.rows}</strong></li>{/each}</ul></details>
        <details><summary>Archive identity</summary><p class="snapshot-id">ID: {snapshot.id}<br />SHA-256: {snapshot.sha256}</p></details>
      {:else if !busy}<p>Export a source deployment or select a saved snapshot before preparing an import.</p>{/if}
    </div>
  </div>
  {/if}
  {#key user}<ConvexSnapshotRestore {user} {connections} {snapshot} jobs={records.imports} {winId} disabled={busy} onJob={updateJob} onBusy={value => { restoreBusy = value; }} />{/key}
</section>
