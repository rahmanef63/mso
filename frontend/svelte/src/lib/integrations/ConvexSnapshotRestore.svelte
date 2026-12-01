<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { getWinState, setWinState } from "../shell/window-feature-state.ts";
  import { executeSnapshot, validateSnapshotJob, type SnapshotInfo, type SnapshotJob } from "./convex-snapshots-api.ts";
  import type { IntegrationConnectionSummary } from "./integrations-api.ts";
  import type { ConvexSnapshotOperation } from "../../../../../lib/contracts/convex-snapshot.ts";
  let { user, connections, snapshot, jobs, winId, disabled = false, onJob, onBusy }: { user: string; connections: IntegrationConnectionSummary[];
    snapshot: SnapshotInfo | null; jobs: SnapshotJob[]; winId?: string; disabled?: boolean; onJob: (job: SnapshotJob) => void; onBusy: (busy: boolean) => void } = $props();
  const saved = untrack(() => getWinState(winId, "integrations.snapshot.restore", { user, connection: "", deployment: "", jobId: "", statusRequired: false }));
  const sameOwner = untrack(() => saved.user === user);
  let connection = $state(sameOwner ? saved.connection : ""), deployment = $state(sameOwner ? saved.deployment : "");
  let jobId = $state(sameOwner ? saved.jobId : ""), statusRequired = $state(sameOwner && saved.statusRequired);
  let confirmation = $state(""), busy = $state(false), error = $state(""), notice = $state("");
  let generation = 0, active: AbortController | undefined, restoredSnapshot = "";
  const availableJobs = $derived(jobs.filter(item => item.snapshotId === snapshot?.id));
  const job = $derived(availableJobs.find(item => item.id === jobId) ?? null);
  const waiting = $derived(job?.phase === "waiting_for_confirmation" && !statusRequired);
  const persist = () => setWinState(winId, "integrations.snapshot.restore", { user, connection, deployment, jobId, statusRequired });

  async function run(action: "prepare" | "commit" | "status" | "verify") {
    if (busy || disabled || !snapshot || (action !== "prepare" && !job)) return;
    const selected = job, source = snapshot, run = ++generation, controller = active = new AbortController();
    const target = action === "prepare" ? connection : selected!.connection;
    const args: Record<string, string> = action === "prepare" ? { deploymentName: deployment.trim(), snapshotId: source.id } :
      action === "commit" ? { jobId: selected!.id, confirmation } : { jobId: selected!.id };
    if (action === "commit") { statusRequired = true; persist(); }
    busy = true; onBusy(true); error = ""; notice = "";
    try {
      const updated = validateSnapshotJob(await executeSnapshot({ user, connection: target }, "convex.snapshot." + action as ConvexSnapshotOperation, args, controller.signal));
      if (run !== generation || controller.signal.aborted) return;
      onJob(updated); jobId = updated.id; confirmation = "";
      if (action === "status") statusRequired = false;
      notice = action === "verify" ? updated.verified ? "Retention verified: table counts, IDs, contents and files match the source snapshot." : "Retention mismatch. Review the listed tables before using this destination." :
        action === "prepare" ? "Preview saved. Review the destination name before submitting the import." : action === "commit" ? "Submission recorded. Check status before verifying retention." : "Import status refreshed.";
    } catch (cause) {
      if (run !== generation || controller.signal.aborted) return;
      error = cause instanceof Error ? cause.message : "Snapshot operation did not finish.";
      if (action === "commit") error = "Submission outcome needs checking. Use Check import status before taking another action.";
      if (action === "prepare") error += " Refresh saved snapshots before preparing another import.";
    } finally { if (run === generation) { busy = false; onBusy(false); } }
  }
  $effect(() => { persist(); });
  $effect(() => {
    const sourceId = snapshot?.id;
    if (!sourceId || sourceId === restoredSnapshot) return;
    restoredSnapshot = sourceId;
    if (!availableJobs.some(item => item.id === jobId)) jobId = availableJobs[0]?.id ?? "";
    confirmation = "";
  });
  onDestroy(() => { generation++; active?.abort(); onBusy(false); });
</script>

<fieldset class="snapshot-restore" disabled={busy || disabled || !snapshot}>
  <legend>Destination import</legend>
  <p>The destination must be empty. A destination backup is saved before upload; source data is preserved.</p>
  <label for="snapshot-job">Saved import</label>
  <select id="snapshot-job" bind:value={jobId} onchange={() => { confirmation = ""; error = ""; notice = ""; }}>
    <option value="">New import</option>{#each availableJobs as item (item.id)}<option value={item.id}>{item.deploymentName} · {item.phase.replaceAll("_", " ")}</option>{/each}
  </select>
  {#if job}
    <p><strong>Destination:</strong> {job.deploymentName}<br /><strong>Connection:</strong> {job.connection}<br /><strong>Status:</strong> {job.phase.replaceAll("_", " ")}</p>
    <p class="snapshot-id">Destination backup: {job.destinationBackupId}</p>
    {#if waiting}
      <label for="snapshot-confirm">Type {job.deploymentName} to confirm the import</label>
      <input id="snapshot-confirm" bind:value={confirmation} autocomplete="off" />
      <button type="button" class="primary" disabled={confirmation !== job.deploymentName} onclick={() => run("commit")}>Import into {job.deploymentName}</button>
    {/if}
    {#if statusRequired || ["committing", "unknown"].includes(job.phase)}<p>Submission is not retryable while its outcome is uncertain. Check the saved job status.</p>{/if}
    <div class="snapshot-actions">
      <button type="button" onclick={() => run("status")}>Check import status</button>
      <button type="button" disabled={job.phase !== "completed"} onclick={() => run("verify")}>Verify retention</button>
    </div>
    {#if job.verified === true}<p role="status">Verified against the source snapshot.</p>{/if}
    {#if job.verified === false}<p class="snapshot-error" role="alert">Mismatched tables: {job.mismatchedTables?.join(", ") || "Unknown. Check retention again."}</p>{/if}
  {:else}
    <label for="snapshot-destination">Destination connection</label>
    <select id="snapshot-destination" bind:value={connection}><option value="">Choose a connection</option>{#each connections as row (row.id)}<option value={row.id}>{row.label} ({row.id})</option>{/each}</select>
    <label for="snapshot-destination-name">Destination deployment</label>
    <input id="snapshot-destination-name" bind:value={deployment} maxlength="63" autocomplete="off" placeholder="empty-deployment-name" />
    <button type="button" disabled={!connection || !deployment.trim() || deployment.trim() === snapshot?.deploymentName} onclick={() => run("prepare")}>Prepare import preview</button>
  {/if}
</fieldset>
{#if busy}<p role="status">Processing the saved snapshot operation...</p>{/if}
{#if error}<p class="snapshot-error" role="alert">{error}</p>{/if}
{#if notice}<p role="status">{notice}</p>{/if}
