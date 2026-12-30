<script lang="ts">
  import { onMount } from "svelte";
  import {
    isValidAppId, isPlainAppUrl, slugifyAppId, validateShellAppDraft,
    type ShellAppDraft,
  } from "./catalog-shell-api.ts";
  import { MANIFEST_MAX_BYTES, parseConnectedAppManifest, type ConnectedAppManifest } from "./catalog-shell-model.ts";
  import DomainBindingPanel from "./DomainBindingPanel.svelte";
  import DiscoveryPanel from "./DiscoveryPanel.svelte";

  let {
    busy,
    onCreate,
    onImport,
    onCancel,
    initialManifest,
  }: {
    busy: boolean;
    onCreate: (draft: ShellAppDraft) => Promise<boolean>;
    onImport: (manifest: ConnectedAppManifest, binding: { id: string; url: string; mode: "embed" | "tab" }) => Promise<boolean>;
    onCancel: () => void;
    initialManifest?: ConnectedAppManifest;
  } = $props();

  type Mode = "connect" | "import" | "discover";

  let mode = $state<Mode>("connect");
  let id = $state("");
  let title = $state("");
  let description = $state("");
  let url = $state("");
  let embed = $state(true);
  let autoId = $state(true);
  let error = $state<string | null>(null);
  let raw = $state("");
  let manifest = $state<ConnectedAppManifest | null>(null);
  let created = $state<{ id: string; title: string; url: string } | null>(null);
  let reading = $state(false);

  let resolvedId = $derived(autoId ? slugifyAppId(title) : id);
  let draft = $derived<ShellAppDraft>({
    id: resolvedId, title, description, url, mode: embed ? "embed" : "tab",
  });
  let problem = $derived(validateShellAppDraft(draft));

  function onTitle(next: string) {
    title = next;
    if (autoId) error = null;
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    if (problem) { error = problem; return; }
    error = null;
    if (await onCreate(draft)) created = { id: draft.id, title: title.trim(), url: url.trim() };
  }

  function reviewManifest(next: ConnectedAppManifest) {
    manifest = next;
    title = next.title;
    description = next.description;
    embed = next.presentation === "embed";
    autoId = false;
    id = next.id;
    error = null;
  }

  onMount(() => {
    if (!initialManifest) return;
    mode = "import";
    raw = JSON.stringify(initialManifest, null, 2);
    reviewManifest(initialManifest);
  });

  function applyManifest() {
    try {
      reviewManifest(parseConnectedAppManifest(raw));
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Invalid manifest.";
    }
  }

  async function readFile(file: File | undefined) {
    if (!file) return;
    reading = true;
    try {
      if (file.size > MANIFEST_MAX_BYTES) throw new Error("Manifest exceeds the 8 KiB limit.");
      raw = await file.text();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not read this file.";
    } finally { reading = false; }
  }

  async function submitImport(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    if (!manifest) { error = "Review a manifest first."; return; }
    if (!isValidAppId(id)) { error = "Use lowercase letters, digits or hyphens for the app ID."; return; }
    if (!isPlainAppUrl(url)) { error = "Enter the app address as http or https without credentials, query or fragment."; return; }
    error = null;
    if (await onImport(manifest, { id, url: url.trim(), mode: embed ? "embed" : "tab" })) {
      created = { id, title: manifest.title, url: url.trim() };
    }
  }

  function prefill(next: { id: string; title: string; description: string; url: string; mode: "embed" | "tab" }) {
    mode = "connect";
    autoId = false;
    id = slugifyAppId(next.id);
    title = next.title;
    description = next.description;
    url = next.url;
    embed = next.mode === "embed";
  }
</script>

<section class="connect" aria-label="Add an app" aria-busy={busy}>
  {#if created}
    <div class="done">
      <p class="feedback ok" role="status">Registered {created.title} as <code>{created.id}</code>.</p>
      <DomainBindingPanel
        appId={created.id}
        appTitle={created.title}
        appUrl={created.url}
        onDone={() => { created = null; onCancel(); }}
        onCancel={() => { created = null; onCancel(); }}
      />
    </div>
  {:else}
    <p class="hint">Register the address of a running app on this computer or a remote host.</p>
    <div class="modes tabs" role="group" aria-label="Add app mode">
      {#each ["connect", "import", "discover"] as item}
        <button type="button" disabled={busy} aria-pressed={mode === item} class:active={mode === item}
          onclick={() => { if (mode !== item) { manifest = null; error = null; mode = item as Mode; } }}
        >{item === "connect" ? "Connect" : item === "import" ? "Import manifest" : "Find running"}</button>
      {/each}
    </div>

    {#if mode === "discover"}
      <DiscoveryPanel onConnect={prefill} />
    {:else if mode === "import" && !manifest}
      <form onsubmit={(event) => { event.preventDefault(); applyManifest(); }} class="form">
        <div class="field">
          <label for="catalog-manifest-file">Manifest file</label>
          <input id="catalog-manifest-file" type="file" accept=".json,application/json" disabled={reading}
            onchange={(event) => void readFile(event.currentTarget.files?.[0])} />
        </div>
        <div class="field">
          <label for="catalog-manifest-json">Manifest JSON</label>
          <textarea id="catalog-manifest-json" rows="8" bind:value={raw} maxlength={MANIFEST_MAX_BYTES} disabled={reading}></textarea>
        </div>
        <p class="hint">
          Publisher names are self-declared. Importing registers a running application; it installs no code and
          grants no access to MSO tools or credentials.
        </p>
        {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
        <div class="actions">
          <button type="submit" class="primary" disabled={reading || !raw.trim()}>Review manifest</button>
          <button type="button" class="ghost" onclick={onCancel}>Cancel</button>
        </div>
      </form>
    {:else}
      <form onsubmit={mode === "import" ? submitImport : submit} class="form" inert={busy}>
        {#if manifest}
          <div class="manifest">
            <p><strong>{manifest.title}</strong> {manifest.version}</p>
            <p class="hint">Publisher: {manifest.publisher} (self-declared). Presentation: {manifest.presentation}.</p>
          </div>
        {/if}
        <div class="field">
          <label for="catalog-app-title">App name</label>
          <input id="catalog-app-title" bind:value={title} oninput={(event) => onTitle(event.currentTarget.value)}
            maxlength="120" readonly={Boolean(manifest)} placeholder="My analytics dashboard" />
        </div>
        <div class="field">
          <label for="catalog-app-id">App ID</label>
          <input id="catalog-app-id" value={resolvedId} oninput={(event) => { id = event.currentTarget.value; }} readonly={Boolean(manifest) || autoId}
            maxlength="64" placeholder="my-analytics" />
          <label class="inline">
            <input type="checkbox" bind:checked={autoId} onchange={() => { id = resolvedId; }} disabled={Boolean(manifest)} />
            Derive the ID from the name
          </label>
        </div>
        <div class="field">
          <label for="catalog-app-url">App address</label>
          <input id="catalog-app-url" bind:value={url} maxlength="2048"
            placeholder="https://app.example.com or http://127.0.0.1:8080" />
          <p class="hint">HTTPS embeds inside MSO; HTTP opens in a new tab. Never put credentials in the address.</p>
        </div>
        <div class="field">
          <label for="catalog-app-description">Description</label>
          <input id="catalog-app-description" bind:value={description} maxlength="240" readonly={Boolean(manifest)} />
        </div>
        <label class="inline">
          <input type="checkbox" bind:checked={embed} />
          Embed this app inside MSO when the address is HTTPS
        </label>

        {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
        {#if !error && problem && (title.trim() || url.trim())}<p class="feedback pending" role="status">{problem}</p>{/if}

        <div class="actions">
          <button type="submit" class="primary" disabled={busy || Boolean(problem)}>
            {busy ? "Registering..." : mode === "import" ? "Import and register" : "Register app"}
          </button>
          {#if manifest}
            <button type="button" onclick={() => { manifest = null; error = null; }}>Back</button>
          {/if}
          <button type="button" class="ghost" onclick={onCancel}>Cancel</button>
        </div>
      </form>
    {/if}
  {/if}
</section>

<style>
  .connect { display: grid; gap: var(--feature-gap); min-width: 0; padding: var(--feature-gap, 0.75rem); border-radius: var(--feature-panel-radius); background: var(--feature-panel); }
  .hint { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .modes { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  .modes button, .actions button { min-height: var(--ui-control-height); font-size: 0.8125rem; }
  .modes button.active { background: var(--accent); color: var(--accent-text); border-color: var(--accent); font-weight: 600; }
  .form { display: grid; gap: 0.5rem; min-width: 0; }
  .field { display: grid; gap: 0.125rem; min-width: 0; }
  label { font-size: 0.8125rem; font-weight: 600; color: var(--text); }
  label.inline { display: flex; align-items: center; gap: 0.375rem; font-weight: 500; min-height: var(--ui-control-height); }
  label.inline input { width: auto; min-height: 0; }
  input, textarea { width: 100%; min-width: 0; }
  textarea { font-family: var(--font-mono); font-size: 0.75rem; }
  .manifest { display: grid; gap: 0.125rem; padding: 0.5rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); background: var(--panel); }
  .manifest p { margin: 0; font-size: 0.8125rem; }
  .actions { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  .ghost { background: transparent; }
  .done { display: grid; gap: 0.625rem; }
  button, input, textarea { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, input, textarea):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
