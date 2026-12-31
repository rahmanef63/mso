<script lang="ts">
  import type { Loadable } from "./appdeck-detail";
  import type { BackupRecord } from "./appdeck-schema";
  import { fmtBytes, fmtStamp } from "./appdeck-view";

  let {
    backups,
    canCreate,
    restoreBlocked,
    running,
    busy,
    onload,
    onbackup,
    onrestore,
  }: {
    backups: Loadable<BackupRecord[]>;
    canCreate: boolean;
    restoreBlocked: boolean;
    running: boolean;
    busy: string | null;
    onload: () => void;
    onbackup: () => void;
    onrestore: (backupId: string) => void;
  } = $props();

  let reasonLabel: Record<string, string> = {
    manual: "Manual", "pre-update": "Before update", "pre-uninstall": "Before uninstall",
    "pre-restore": "Before restore", unknown: "Other",
  };

  // Inline confirmation, one row at a time: a restore overwrites the live state
  // directory, so the second click must be a deliberate act on the SAME snapshot.
  let pendingId = $state<string | null>(null);

  function ask(id: string) { pendingId = id; }
  function cancel() { pendingId = null; }
  function confirm() {
    const id = pendingId;
    pendingId = null;
    if (id) onrestore(id);
  }
</script>

<div class="pane">
  <div class="block-head">
    <h4>Backups</h4>
    <div class="row">
      <button disabled={backups.kind === "loading" || busy !== null} onclick={onload}>
        {backups.kind === "loading" ? "Loading..." : "Refresh"}
      </button>
      {#if canCreate && !running}
        <button class="primary" disabled={busy !== null} onclick={onbackup}>
          {busy === "action:backup" ? "Starting..." : "Create backup"}
        </button>
      {/if}
    </div>
  </div>
  <p class="hint">
    Snapshots live on this host. MSO keeps the newest three per app and prunes older ones automatically.
  </p>
  {#if restoreBlocked}
    <p class="hint">{running ? "Stop this app before backing up or restoring its files."
      : "The host could not confirm this app is stopped. Resolve the diagnostic before restoring."}</p>
  {/if}
  {#if backups.kind === "idle" || backups.kind === "loading"}
    <p class="hint">Reading saved snapshots...</p>
  {:else if backups.kind === "error"}
    <p class="feedback error" role="alert">{backups.message}</p>
  {:else if backups.data.length === 0}
    <p class="hint">No backups yet. Create one before an update if you want a rollback point.</p>
  {:else}
    <ul class="backups">
      {#each backups.data as backup (backup.id)}
        <li data-pending={pendingId === backup.id ? "yes" : "no"}>
          <div class="backup-head">
            <code>{backup.id}</code>
            <span class="pill">{reasonLabel[backup.reason] ?? backup.reason}</span>
          </div>
          <p class="meta">
            {fmtStamp(backup.createdAt)} · {fmtBytes(backup.bytes)}
            {#if backup.files !== null}· {backup.files} files{/if}
          </p>
          {#if backup.source}<p class="meta source">{backup.source}</p>{/if}
          {#if pendingId === backup.id}
            <div class="confirm" role="group" aria-label={`Confirm restore of ${backup.id}`}>
              <p>
                Restore this snapshot over the live state directory? The current state is snapshotted first
                and becomes the undo. Files added since this snapshot are left in place.
              </p>
              <div class="row">
                <button class="danger" disabled={busy !== null || restoreBlocked} onclick={confirm}>
                  {busy === "restore" ? "Starting..." : "Back up state, then restore"}
                </button>
                <button class="ghost" onclick={cancel}>Cancel</button>
              </div>
            </div>
          {:else}
            <button class="ghost" disabled={busy !== null || restoreBlocked} onclick={() => ask(backup.id)} aria-label={`Restore ${backup.id}`}>
              Restore
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .pane { display: grid; gap: 0.5rem; min-width: 0; }
  .block-head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  h4 { margin: 0; font-size: 0.9375rem; color: var(--text); }
  .row { display: flex; flex-wrap: wrap; gap: 0.375rem; }
  button {
    min-height: var(--ui-control-height); padding: 0 0.75rem; border: 1px solid var(--border); border-radius: var(--ui-control-radius);
    background: var(--panel-solid); color: var(--text); font-size: var(--feature-command-type); font-weight: 600; cursor: pointer;
  }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  button {
    transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
  }
  button:enabled:hover:not(.primary) { background: var(--fill); }
  button.primary:enabled:hover { filter: brightness(1.06); }
  button:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-text); }
  button.danger { border-color: var(--danger); color: var(--danger); background: var(--danger-bg); }
  button.ghost { background: transparent; justify-self: start; }
  .hint { margin: 0; font-size: 0.875rem; color: var(--muted); overflow-wrap: anywhere; }
  .backups { list-style: none; display: grid; gap: 0.5rem; margin: 0.25rem 0 0; padding: 0; }
  .backups li {
    display: grid; gap: 0.125rem; min-width: 0; padding: 0.625rem;
    border: 1px solid var(--border); border-radius: var(--ui-control-radius); background: var(--panel);
  }
  .backups li[data-pending="yes"] { border-color: var(--danger); }
  .backup-head { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; }
  .backup-head code { font-size: 0.8125rem; color: var(--text); overflow-wrap: anywhere; }
  .pill {
    padding: 0.0625rem 0.4375rem; border: 1px solid var(--border); border-radius: 999px;
    font-size: 0.6875rem; color: var(--muted);
  }
  .meta { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .source { font-family: var(--font-mono); }
  .confirm { display: grid; gap: 0.375rem; margin-top: 0.25rem; }
  .confirm p { margin: 0; font-size: 0.8125rem; color: var(--text); }
</style>
