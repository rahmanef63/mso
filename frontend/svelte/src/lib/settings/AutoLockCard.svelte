<script lang="ts">
  import {
    autoLockLabel,
    isAutoLockMinutes,
    AUTO_LOCK_CHOICES,
    type AutoLockMinutes,
  } from "./settings-autolock.ts";

  let {
    role = null,
    minutes = 0,
    saving = false,
    onChange,
  }: {
    role?: "viewer" | "operator" | "owner" | null;
    minutes?: number;
    saving?: boolean;
    onChange?: (minutes: AutoLockMinutes) => void;
  } = $props();

  let isOwner = $derived(role === "owner");
  let current = $derived<AutoLockMinutes>(isAutoLockMinutes(minutes) ? minutes : 0);

  function handleChange(event: Event) {
    const value = Number((event.currentTarget as HTMLSelectElement).value);
    if (!isAutoLockMinutes(value)) return;
    onChange?.(value);
  }
</script>

<div class="settings-card" data-autolock-state={isOwner ? "editable" : "read-only"}>
  <h3 class="card-heading">Auto-Lock When Idle</h3>
  <p class="status-msg">
    The lock screen hides the workspace behind the sign-in guard after this much inactivity.
    The preference is stored with the shared workspace settings, so it follows the Owner
    device across browsers.
  </p>
  <div class="field">
    <label for="settings-auto-lock">Idle timeout</label>
    <select
      id="settings-auto-lock"
      value={String(current)}
      disabled={!isOwner || saving}
      onchange={handleChange}
    >
      {#each AUTO_LOCK_CHOICES as choice (choice)}
        <option value={String(choice)}>{autoLockLabel(choice)}</option>
      {/each}
    </select>
  </div>
  {#if !isOwner}
    <p class="feedback pending">Owner role is required to change the idle timeout.</p>
  {/if}
</div>

<style>
  .settings-card {
    display: grid;
    gap: 0.75rem;
    padding: 0.875rem 1rem;
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: 0.75rem;
    min-width: 0;
  }
  .card-heading { margin: 0; font-size: 0.875rem; font-weight: 600; color: var(--text); }
  .status-msg { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .field { display: grid; gap: 0.25rem; min-width: 0; max-width: 18rem; }
  .field label { font-size: 0.78rem; color: var(--muted); }
  .field select {
    min-height: 2.25rem;
    padding: 0.35rem 0.5rem;
    font: inherit;
    font-size: 0.875rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0.5rem;
  }
  .feedback { margin: 0; font-size: 0.8125rem; }
  .feedback.pending { color: var(--muted); }
  @media (pointer: coarse) {
    .field select { min-height: 2.75rem; }
  }
</style>
