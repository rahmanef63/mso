<script lang="ts">
  import { onMount } from "svelte";
  import { createDevicesController, type DevicesState } from "./devices-controller";
  import type { DeviceRole } from "./host-api";

  let { currentDeviceId }: { currentDeviceId: string | null } = $props();

  let view = $state<DevicesState>({ kind: "loading" });
  let pendingRoles = $state<Record<string, DeviceRole>>({});
  let roleChange = $state<{ id: string; role: DeviceRole } | null>(null);
  const permissions = {
    viewer: "Can inspect the workspace.",
    operator: "Can change workloads and run permitted operations.",
    owner: "Full host access including Terminal, secrets and device approvals.",
  };
  let confirmRevokeId = $state<string | null>(null);
  let controller: ReturnType<typeof createDevicesController> | undefined;

  onMount(() => {
    controller = createDevicesController((next) => {
      view = next;
      roleChange = null;
      confirmRevokeId = null;
      pendingRoles = {};
    });
    void controller.refresh();
    return () => controller?.dispose();
  });

  function chosenRole(id: string): DeviceRole {
    return pendingRoles[id] ?? "viewer";
  }

  function formatTime(ms: number): string {
    if (!ms) return "Unknown";
    return new Date(ms).toLocaleString();
  }

  function roleFrom(target: EventTarget | null): DeviceRole {
    return (target as HTMLSelectElement).value as DeviceRole;
  }

  function setPendingRole(id: string, role: DeviceRole) {
    pendingRoles = { ...pendingRoles, [id]: role };
  }
</script>

<section aria-labelledby="devices-title" aria-busy={view.kind === "loading"} data-devices-state={view.kind}>
  <header class="feature-header">
    <h2 id="devices-title" class="app-title">Devices &amp; Approvals</h2>
    <button disabled={view.kind === "loading" || (view.kind === "ready" && !!view.busyId)} onclick={() => void controller?.refresh()}>
      {view.kind === "loading" ? "Loading..." : "Refresh devices"}
    </button>
  </header>

  <div role="status" aria-live="polite">
    {#if view.kind === "loading"}
      <p>Loading approved and pending devices...</p>
    {:else if view.kind === "error"}
      <p class="feedback error">{view.message}</p>
    {:else}
      {#if view.notice}
        <p class="feedback ok">{view.notice}</p>
      {/if}
      {#if view.error}
        <p class="feedback error" role="alert">{view.error}</p>
      {/if}

      {@const pendingList = Object.entries(view.inventory.pending)}
      {@const approvedList = Object.entries(view.inventory.approved)}

      <div class="device-group">
        <h3>Pending requests ({pendingList.length})</h3>
        {#if pendingList.length === 0}
          <p class="device-meta">No devices waiting for approval.</p>
        {:else}
          <ul class="device-list">
            {#each pendingList as [id, item] (id)}
              <li class="device-row">
                <div class="device-info">
                  <strong>{item.label}</strong>
                  <span class="device-meta">{permissions[chosenRole(id)]}</span>
                  <span class="device-meta"><code>{id.slice(0, 12)}</code> · {item.ip} · {item.attempts} {item.attempts === 1 ? "attempt" : "attempts"}</span>
                </div>
                <div class="device-controls">
                  <label class="sr-only" for={`pending-role-${id}`}>Role for {item.label}</label>
                  <select
                    id={`pending-role-${id}`}
                    value={chosenRole(id)}
                    disabled={!!view.busyId}
                    onchange={(e) => setPendingRole(id, roleFrom(e.currentTarget))}
                  >
                    <option value="viewer">viewer</option>
                    <option value="operator">operator</option>
                    <option value="owner">owner</option>
                  </select>
                  <button
                    class="primary"
                    disabled={!!view.busyId}
                    onclick={() => void controller?.approve(id, item.label, chosenRole(id))}
                  >
                    Approve as {chosenRole(id)}
                  </button>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>

      <div class="device-group">
        <h3>Approved devices ({approvedList.length})</h3>
        {#if approvedList.length === 0}
          <p>No approved devices recorded.</p>
        {:else}
          <ul class="device-list">
            {#each approvedList as [id, item] (id)}
              {@const isSelf = id === currentDeviceId}
              <li class="device-row">
                <div class="device-info">
                  <strong>{item.label}{#if isSelf}{" (This device)"}{/if}</strong>
                  <span class="device-meta"><code>{id.slice(0, 12)}</code> · Approved {formatTime(item.approvedAt)}</span>
                  {#if isSelf}
                    <span class="device-meta">To change your role, use another owner device or the CLI.</span>
                  {/if}
                </div>
                <div class="device-controls">
                  <label class="sr-only" for={`approved-role-${id}`}>Role for {item.label}</label>
                  <select
                    id={`approved-role-${id}`}
                    value={roleChange?.id === id ? roleChange.role : item.role}
                    disabled={isSelf || !!view.busyId}
                    title={isSelf ? "Use another owner device or CLI to change this device" : "Change device role"}
                    onchange={(e) => {
                      confirmRevokeId = null;
                      const role = roleFrom(e.currentTarget);
                      roleChange = role === item.role ? null : { id, role };
                    }}
                  >
                    <option value="viewer">viewer</option>
                    <option value="operator">operator</option>
                    <option value="owner">owner</option>
                  </select>
                  {#if !isSelf}
                    {#if roleChange?.id === id}
                      {@const role = roleChange.role}
                      <span class="device-meta" role="status">{permissions[role]}</span>
                      <button disabled={!!view.busyId} onclick={() => { roleChange = null; }}>Cancel</button>
                      <button class="primary" disabled={!!view.busyId} onclick={() => void controller?.setRole(id, role)}>
                        Change to {role}
                      </button>
                    {:else if confirmRevokeId === id}
                      <button
                        class="danger"
                        disabled={!!view.busyId}
                        onclick={() => { confirmRevokeId = null; void controller?.revoke(id); }}
                      >
                        Confirm revoke
                      </button>
                      <button disabled={!!view.busyId} onclick={() => { confirmRevokeId = null; }}>
                        Cancel
                      </button>
                    {:else}
                      <button disabled={!!view.busyId} onclick={() => { roleChange = null; confirmRevokeId = id; }}>
                        Revoke
                      </button>
                    {/if}
                  {/if}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  </div>
</section>

<style>
  .device-meta { margin: 0; color: var(--muted); font-size: 0.8125rem; line-height: 1.45; overflow-wrap: anywhere; }
  .device-group {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }

  .device-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.5rem;
  }

  .device-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.75rem;
    padding: 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--feature-panel);
    min-width: 0;
  }

  .device-info {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
    flex: 1 1 12rem;
    overflow-wrap: anywhere;
  }

  .device-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .device-controls .device-meta { flex: 1 1 100%; }
  .device-group h3 { margin-block: 0.5rem 0.125rem; }
  @container feature (max-width: 34rem) {
    .device-info { flex-basis: 100%; }
    .device-controls { width: 100%; min-width: 0; }
    .device-controls :is(select, button) { flex: 1 1 auto; max-width: 100%; min-height: 44px; }
  }
  @media (pointer: coarse) {
    .device-controls button,
    .device-controls select {
      min-height: 44px;
    }
  }
</style>
