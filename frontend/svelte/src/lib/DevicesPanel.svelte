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
  let panelWidth = $state(0);
  let detailId = $state<string | null>(null);
  let detailButton = $state<HTMLButtonElement>();
  let listTrigger: HTMLButtonElement | null = null;
  let selected = $state<AccessEntry | null>(null);
  let role = $state<DeviceRole>("viewer");
  let revoking = $state(false);
  let failure = $state<string | null>(null);
  let controller: ReturnType<typeof createDevicesController> | undefined;
  let busy = $derived(view.kind === "loading" || (view.kind === "ready" && !!view.busyId));
  let split = $derived(panelWidth >= 640);
  let detail = $derived.by((): AccessEntry | null => {
    if (view.kind !== "ready" || !detailId) return null;
    const item = view.inventory.approved[detailId] ?? view.inventory.pending[detailId];
    return item ? { id: detailId, item } : null;
  });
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

  async function openDetails(entry: AccessEntry, trigger: HTMLButtonElement) {
    if (!split) {
      await inspect(entry);
      return;
    }
    detailId = entry.id;
    listTrigger = trigger;
    await tick();
    detailButton?.focus();
  }

  async function inspect(entry: AccessEntry) {
    failure = null;
    selected = entry;
    role = "role" in entry.item ? entry.item.role : "viewer";
    revoking = false;
    await tick();
    if (dialog.isConnected && !dialog.open) dialog.showModal();
  }
</script>

<section class="utility-panel devices" bind:clientWidth={panelWidth} aria-labelledby="devices-title" aria-busy={busy} data-devices-state={view.kind}
  data-window-layout={view.kind === "ready" && split ? "panel" : undefined}>
  <h2 id="devices-title" class="sr-only">Devices &amp; Approvals</h2>
  <header class="utility-toolbar">
    <label class="utility-search">
      <UtilityIcon name="search" size={16} />
      <input type="search" aria-label="Search devices" placeholder="Search by name, role, or ID" bind:value={query} bind:this={search} />
    </label>
    <button class="utility-icon" title="Refresh devices" aria-label="Refresh devices" disabled={busy} onclick={() => void controller?.refresh()}>
      <UtilityIcon name="refresh" />
    </button>
  </header>

  {#if view.kind === "loading"}
    <p role="status">Loading devices…</p>
  {:else if view.kind === "error"}
    <p class="feedback error" role="alert">{view.message}</p>
    <div><button type="button" onclick={() => void controller?.refresh()}>Retry</button></div>
  {:else}
    {#if view.notice}<p class="feedback ok" role="status">{view.notice}</p>{/if}
    <div class="access-layout" class:split>
      <div class="access-groups">
        {#each groups as group (group.name)}
          <section aria-label={group.name}>
            <h3 class="utility-heading">{group.name === "Requests" ? "Pending approvals" : "Approved devices"} <small>{group.rows.length} {group.rows.length === 1 ? "device" : "devices"}</small></h3>
            <ul class="utility-group">
              {#each group.rows as entry (entry.id)}
                {@const { id, item } = entry}
                <li>
                  <button class="access-row" type="button" aria-haspopup={split ? undefined : "dialog"}
                    aria-current={split && detailId === id ? "true" : undefined}
                    onclick={(event) => void openDetails(entry, event.currentTarget)}>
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
      </div>

      {#if split && groups.length}
        <aside class="access-detail" aria-label="Device details">
          {#if detail}
            <div class="utility-toolbar">
              <h3>{detail.item.label}</h3>
              <button class="utility-icon" type="button" aria-label="Close device preview" onclick={() => {
                detailId = null;
                if (listTrigger?.isConnected) listTrigger.focus();
                else search?.focus();
              }}><UtilityIcon name="xmark" /></button>
            </div>
            {@render deviceFacts(detail)}
            <button type="button" class="primary" bind:this={detailButton} onclick={() => detail && inspect(detail)}>
              {"role" in detail.item ? (detail.id === currentDeviceId ? "View access" : "Manage access") : "Review request"}
            </button>
          {:else}
            <p class="utility-caption">Select a device to see its access details.</p>
          {/if}
        </aside>
      {/if}
    </div>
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
      {@render deviceFacts(selected)}
      {#if self && "role" in item}
        <p>This device has {item.role} access. Use another owner device or the CLI to change it.</p>
      {:else}
        <div class="utility-toolbar">
          <label for={`${approved ? "approved" : "pending"}-role-${id}`}>Role</label>
          <select id={`${approved ? "approved" : "pending"}-role-${id}`} bind:value={role} disabled={busy || revoking}>
            <option value="viewer">Viewer</option>
            <option value="operator">Operator</option>
            <option value="owner">Owner</option>
          </select>
        </div>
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

{#snippet deviceFacts(entry: AccessEntry)}
  {@const { id, item } = entry}
  <dl class="utility-properties">
    <div><dt>Device ID</dt><dd><code>{id}</code></dd></div>
    {#if "role" in item}
      <div><dt>Access role</dt><dd class="access-level">{item.role}</dd></div>
      <div><dt>Approved</dt><dd>{deviceDate(item.approvedAt, true)}</dd></div>
    {:else}
      <div><dt>IP address</dt><dd>{item.ip}</dd></div>
      <div><dt>First request</dt><dd>{deviceDate(item.firstSeen, true)}</dd></div>
      <div><dt>Attempts</dt><dd>{item.attempts}</dd></div>
    {/if}
    {#if item.lastSeen}<div><dt>Last seen</dt><dd>{deviceDate(item.lastSeen, true)}</dd></div>{/if}
  </dl>
{/snippet}
