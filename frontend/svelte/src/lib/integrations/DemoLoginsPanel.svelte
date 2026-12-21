<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { demoScope } from "./integrations-routing-schema.ts";
  import { ApiError } from "./integrations-api.ts";
  import type { IntegrationFolderBinding } from "./integrations-schema.ts";
  import {
    createDemoLogin, deleteDemoLogin, listDemoLogins, revealDemoPassword, type DemoLogin,
  } from "./integrations-demo-api.ts";
  import SecretRevealField from "./SecretRevealField.svelte";

  // Demo logins for one routed project folder. Passwords never come with the list;
  // each one is read on demand and the read is audited by the server.
  let { bindings, owner, initialCwd = null, onChanged }: {
    bindings: IntegrationFolderBinding[];
    owner: string | null;
    initialCwd?: string | null;
    onChanged: (message: string) => void;
  } = $props();

  let scope = $derived(demoScope(bindings, owner, initialCwd));
  let folder = $state(untrack(() => scope.selected));
  let loadedFolder = $state("");
  let active = true;
  let rows = $state<DemoLogin[]>([]);
  let loading = $state(false);
  let busy = $state(false);
  let error = $state("");
  let removing = $state<string | null>(null);
  let email = $state("");
  let password = $state("");
  let label = $state("");
  let site = $state("");
  let notes = $state("");
  let copied = $state("");

  let request: AbortController | undefined;
  onDestroy(() => { active = false; request?.abort(); });
  let dirty = $derived(Boolean(email || password || label || site || notes));

  function discard() {
    email = password = label = site = notes = "";
    error = "";
  }

  async function load(cwd: string) {
    request?.abort();
    loadedFolder = "";
    rows = [];
    copied = "";
    removing = null;
    if (!owner || !scope.folders.some((item) => item.path === cwd)) return;
    const current = request = new AbortController();
    loading = true;
    error = "";
    try {
      const next = await listDemoLogins(cwd, owner, current.signal);
      if (current !== request || current.signal.aborted) return;
      rows = next;
      loadedFolder = cwd;
    } catch (cause) {
      if (current !== request || current.signal.aborted) return;
      rows = [];
      error = cause instanceof ApiError ? cause.message : "Could not load demo logins.";
    } finally {
      if (current === request) loading = false;
    }
  }

  $effect(() => {
    const cwd = folder;
    if (cwd) void load(cwd);
    return () => request?.abort();
  });

  async function run(task: () => Promise<void>, message: string) {
    if (busy || !folder || loadedFolder !== folder) return;
    busy = true;
    error = "";
    try {
      await task();
      if (!active) return;
      removing = null;
      onChanged(message);
      await load(folder);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "The change could not be saved.";
    } finally {
      busy = false;
    }
  }

  function create() {
    const cwd = folder;
    const expectedOwner = owner;
    if (!expectedOwner) return;
    const saved = email.trim();
    void run(async () => {
      await createDemoLogin(cwd, expectedOwner, { email, password, label, site, notes });
      discard();
    }, `Demo login ${saved} saved.`);
  }

  async function copyEmail(row: DemoLogin) {
    try { await navigator.clipboard.writeText(row.email); copied = row.id; } catch { copied = ""; }
  }
</script>

<section class="demo-logins" aria-labelledby="demo-logins-title">
  <h3 id="demo-logins-title">Demo logins</h3>
  <p class="int-hint">Throwaway sign-ins an agent may create to test a site in this project. Passwords are never listed, only shown on request.</p>

  {#if scope.folders.length === 0}
    <p class="int-hint">Route a project folder to this owner under Owner and routing first.</p>
  {:else}
    <div class="field">
      <label for="demo-folder">Project folder</label>
      <select id="demo-folder" bind:value={folder} disabled={busy || dirty}>
        <option value="" disabled>Choose a project folder</option>
        {#each scope.folders as binding (binding.path)}<option value={binding.path}>{binding.path}</option>{/each}
      </select>
    </div>

    {#if !folder}
      <p class="int-hint">{initialCwd ? "This address does not match a folder for the selected owner." : "Select a folder to manage its demo logins."}</p>
    {:else if loading}
      <p class="int-hint" role="status">Loading demo logins...</p>
    {:else if loadedFolder !== folder}
      <button type="button" class="int-btn-secondary" onclick={() => void load(folder)}>Retry</button>
    {:else if rows.length === 0}
      <p class="int-hint">No demo logins for this folder yet.</p>
    {:else}
      <ul class="demo-list">
        {#each rows as row (row.id)}
          <li class="int-conn-card">
            <div class="demo-head">
              <strong>{row.label ?? row.email}</strong>
              <span class="int-hint">{row.email}{row.site ? ` · ${row.site}` : ""}</span>
            </div>
            {#if row.notes}<p class="int-hint">{row.notes}</p>{/if}
            <button type="button" class="int-btn-secondary" onclick={() => void copyEmail(row)}>
              {copied === row.id ? "Email copied" : `Copy email ${row.email}`}
            </button>
            <SecretRevealField label="Password" owner={row.email} read={(signal) => revealDemoPassword(folder, row.id, signal)} />
            {#if removing === row.id}
              <button type="button" class="int-btn-secondary demo-danger" disabled={busy}
                onclick={() => void run(() => deleteDemoLogin(folder, row.id), `Demo login ${row.email} deleted.`)}>Confirm delete</button>
              <button type="button" class="int-btn-secondary" disabled={busy} onclick={() => { removing = null; }}>Cancel</button>
            {:else}
              <button type="button" class="int-btn-secondary" disabled={busy}
                onclick={() => { removing = row.id; }}>{`Delete demo login ${row.email}`}</button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if folder && loadedFolder === folder}
      <form class="demo-form" aria-label="New demo login" onsubmit={(event) => { event.preventDefault(); create(); }}>
        <h4>New demo login</h4>
        <div class="field"><label for="demo-email">Demo email</label><input id="demo-email" type="email" disabled={busy} bind:value={email} autocomplete="off" /></div>
        <div class="field"><label for="demo-password">Password</label><input id="demo-password" type="password" disabled={busy} bind:value={password} autocomplete="new-password" /></div>
        <div class="field"><label for="demo-label">Label (optional)</label><input id="demo-label" disabled={busy} bind:value={label} maxlength="120" /></div>
        <div class="field"><label for="demo-site">Site or URL (optional)</label><input id="demo-site" disabled={busy} bind:value={site} maxlength="2048" /></div>
        <div class="field"><label for="demo-notes">Notes (optional)</label><input id="demo-notes" disabled={busy} bind:value={notes} maxlength="2000" /></div>
        <button type="submit" class="int-btn-primary" disabled={busy || !email.trim() || !password}>Save demo login</button>
        {#if dirty}
          <p class="int-hint">Save or discard this draft before switching folders.</p>
          <button type="button" class="int-btn-secondary" disabled={busy} onclick={discard}>Discard draft</button>
        {/if}
      </form>
    {/if}
  {/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
</section>

<style>
  .demo-logins { display: grid; gap: 0.75rem; }
  .demo-list { display: grid; gap: 0.5rem; margin: 0; padding: 0; list-style: none; }
  .demo-head { display: grid; gap: 0.125rem; overflow-wrap: anywhere; }
  .demo-form { display: grid; gap: 0.5rem; max-width: 32rem; }
  .demo-form h4 { margin: 0; }
  .demo-danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 40%, transparent); }
</style>
