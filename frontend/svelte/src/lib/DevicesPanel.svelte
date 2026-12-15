<script lang="ts">
  import { onMount, tick } from "svelte";
  import { createDevicesController, type DevicesState } from "./devices-controller";
  import { accessGroups, deviceDate, deviceGlyph, type AccessEntry } from "./device-list";
  import type { DeviceRole } from "./host-api";
  import UtilityIcon from "./shell/UtilityIcon.svelte";
  import "./devices.css";

  let { currentDeviceId }: { currentDeviceId: string | null } = $props();
  let view = $state<DevicesState>({ kind: "loading" });
  let query = $state("");
  let search: HTMLInputElement;
  let dialog: HTMLDialogElement;
  let selected = $state<AccessEntry | null>(null);
  let role = $state<DeviceRole>("viewer");
  let revoking = $state(false);
  let failure = $state<string | null>(null);
  let controller: ReturnType<typeof createDevicesController> | undefined;
  let busy = $derived(view.kind === "loading" || (view.kind === "ready" && !!view.busyId));
  let groups = $derived(view.kind === "ready" ? accessGroups(view.inventory, currentDeviceId, query) : []);
  const permissions = {
    viewer: "Can inspect the workspace.",
    operator: "Can change workloads and run permitted operations.",
    owner: "Full host access including Terminal, secrets and device approvals.",
  };

  onMount(() => {
    controller = createDevicesController((next) => {
      if (next.kind === "ready" && next.notice) {
        const trigger = dialog.open;
        dialog.close();
        if (trigger) void tick().then(() => {
          if (document.activeElement === document.body) search?.focus();
        });
      }
      failure = next.kind === "ready" ? next.error : null;
      view = next;
    });
    void controller.refresh();
    return () => controller?.dispose();
  });

  async function inspect(entry: AccessEntry) {
    failure = null;
    selected = entry;
    role = "role" in entry.item ? entry.item.role : "viewer";
    revoking = false;
    await tick();
    dialog.showModal();
  }
</script>

<section class="utility-panel devices" aria-labelledby="devices-title" aria-busy={busy} data-devices-state={view.kind}>
  <h2 id="devices-title" class="sr-only">Devices &amp; Approvals</h2>
  <header class="utility-toolbar">
    <label class="utility-search">
      <UtilityIcon name="search" size={16} />
      <input type="search" aria-label="Search devices" placeholder="Search devices" bind:value={query} bind:this={search} />
    </label>
    <button class="utility-icon" title="Refresh devices" aria-label="Refresh devices" disabled={busy} onclick={() => void controller?.refresh()}>
      <UtilityIcon name="refresh" />
    </button>
  </header>

  {#if view.kind === "loading"}
    <p role="status">Loading devices…</p>
  {:else if view.kind === "error"}
    <p class="feedback error" role="alert">{view.message}</p>
  {:else}
    {#if view.notice}<p class="feedback ok" role="status">{view.notice}</p>{/if}
    {#each groups as group (group.name)}
      <section aria-label={group.name}>
        <h3 class="utility-heading">{group.name} <small>{group.rows.length} {group.rows.length === 1 ? "device" : "devices"}</small></h3>
        <ul class="utility-group">
          {#each group.rows as entry (entry.id)}
            {@const { id, item } = entry}
            <li>
              <button class="access-row" aria-haspopup="dialog" onclick={() => void inspect(entry)}>
                <span class="access-symbol"><UtilityIcon name={deviceGlyph(item.label)} size={23} /></span>
                <span class="access-name">
                  <strong>{item.label}</strong>
                  <span class="access-meta">
                    {#if id === currentDeviceId}
                      This device
                    {:else if "role" in item}
                      {item.lastSeen ? "Last seen" : "Approved"} {deviceDate(item.lastSeen ?? item.approvedAt)}
                      <span class="access-id"> · {id.slice(-6)}</span>
                    {:else}
                      {item.ip} · {deviceDate(item.firstSeen)}
                    {/if}
                  </span>
                </span>
                <span class="access-level">{"role" in item ? item.role : "Review"}</span>
                <UtilityIcon name="chevron-right" size={15} />
              </button>
            </li>
          {/each}
        </ul>
      </section>
    {:else}
      <p role="status">{query.trim() ? "No matching devices." : "No devices have requested access."}</p>
      {#if query.trim()}<button onclick={() => { query = ""; search.focus(); }}>Clear search</button>{/if}
    {/each}
  {/if}

  <dialog class="feature-dialog access-dialog" bind:this={dialog} aria-labelledby="access-title"
    oncancel={(event) => { if (busy) event.preventDefault(); }} onclose={() => { selected = null; }}>
    {#if selected}
      {@const { item, id } = selected}
      {@const approved = "role" in item}
      {@const self = id === currentDeviceId}
      <header class="utility-toolbar">
        <span class="access-symbol"><UtilityIcon name={deviceGlyph(item.label)} size={23} /></span>
        <h2 id="access-title">{item.label}</h2>
        <button class="utility-icon" aria-label="Close device details" disabled={busy} onclick={() => dialog.close()}><UtilityIcon name="xmark" /></button>
      </header>
      <dl class="utility-properties">
        <div><dt>Device ID</dt><dd><code>{id}</code></dd></div>
        {#if "approvedAt" in item}
          <div><dt>Approved</dt><dd>{deviceDate(item.approvedAt, true)}</dd></div>
        {:else}
          <div><dt>IP address</dt><dd>{item.ip}</dd></div>
          <div><dt>First request</dt><dd>{deviceDate(item.firstSeen, true)}</dd></div>
          <div><dt>Attempts</dt><dd>{item.attempts}</dd></div>
        {/if}
        {#if item.lastSeen}<div><dt>Last seen</dt><dd>{deviceDate(item.lastSeen, true)}</dd></div>{/if}
      </dl>
      {#if self && "role" in item}
        <p>This device has {item.role} access. Use another owner device or the CLI to change it.</p>
      {:else}
        <label class="utility-toolbar">Role
          <select id={`${approved ? "approved" : "pending"}-role-${id}`} bind:value={role} disabled={busy || revoking}>
            <option value="viewer">Viewer</option>
            <option value="operator">Operator</option>
            <option value="owner">Owner</option>
          </select>
        </label>
        <p class="utility-caption" role="status">{revoking ? "This device will lose access to the workspace." : permissions[role]}</p>
        {#if failure}<p class="feedback error" role="alert">{failure}</p>{/if}
        <footer>
          {#if "role" in item}
            {#if revoking || role !== item.role}
              {@const previous = item.role}
              <button disabled={busy} onclick={() => { failure = null; revoking = false; role = previous; }}>Cancel</button>
              {#if revoking}
                <button class="danger" disabled={busy} onclick={() => void controller?.revoke(id)}>Confirm revoke</button>
              {:else}
                <button class="primary" disabled={busy} onclick={() => void controller?.setRole(id, role)}>Change to {role}</button>
              {/if}
            {:else}
              <button class="danger" disabled={busy} onclick={() => { revoking = true; }}>Revoke access</button>
            {/if}
          {:else}
            <button disabled={busy} onclick={() => dialog.close()}>Cancel</button>
            <button class="primary" disabled={busy} onclick={() => void controller?.approve(id, item.label, role)}>Approve as {role}</button>
          {/if}
        </footer>
      {/if}
    {/if}
  </dialog>
</section>
