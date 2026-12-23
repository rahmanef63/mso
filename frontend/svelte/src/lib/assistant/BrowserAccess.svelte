<script lang="ts">
  import "./BrowserAccess.css";
  import { onMount } from "svelte";
  import type { AgentProfileSummary } from "./assistant-types";
  import {
    browserAccess, browserGrantBody, browserGrantStatus,
    type BrowserAccessResult, type BrowserControlDraft, type BrowserGrantRow,
  } from "./assistant-browser-api";

  let { profile }: { profile: AgentProfileSummary } = $props();
  const uid = $props.id();
  const lifetime = new AbortController();

  let grant = $state<BrowserGrantRow | null>(null);
  let available = $state(false);
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let editing = $state(false);
  let project = $state("");
  let startUrl = $state("");
  let controls = $state<BrowserControlDraft[]>([]);
  let navigate = $state(false);
  let keepState = $state(false);
  let minutes = $state(60);

  let status = $derived(grant ? browserGrantStatus(grant, profile.revision) : "Off");
  let usable = $derived(grant !== null && grant.state !== "revoked" && !grant.expired && grant.profileRevision === profile.revision);

  async function send(body?: Record<string, unknown>): Promise<boolean> {
    busy = true;
    error = null;
    try {
      const result: BrowserAccessResult = await browserAccess(lifetime.signal, body);
      if (!result.ok) { error = result.note; return false; }
      available = result.available;
      grant = result.grants.find((row) => row.profileId === profile.id) ?? null;
      loaded = true;
      return true;
    } catch { return false; } finally { busy = false; }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (await send(browserGrantBody(profile, { project, startUrl, controls, navigate, keepState, minutes }))) editing = false;
  }
  const change = (action: "takeover" | "resume" | "revoke") => { if (grant) void send({ action, grantId: grant.id }); };

  onMount(() => { void send(); return () => lifetime.abort(); });
</script>

<section class="item-card browser-access" aria-labelledby={`${uid}-title`}>
  <div class="item-top">
    <strong id={`${uid}-title`}>Browser access</strong>
    <span class="badge" role="status">{loaded ? status : busy ? "Checking" : "Unknown"}</span>
  </div>

  {#if grant && usable}
    <p class="item-desc">Approved for {grant.startUrl} in project {grant.project} until {new Date(grant.expiresAt).toLocaleString()}.</p>
    <p class="item-meta">
      Controls: {Object.values(grant.controls).map((row) => row.name).join(", ") || "none, it can only read"}.
      {grant.actions.includes("navigate") ? "It may open other pages on this site." : ""}
      {grant.keepState ? "Page storage is kept between tasks." : "Each task starts with empty storage."}
    </p>
    <div class="access-actions">
      {#if grant.state === "active"}
        <button type="button" class="mini-btn" disabled={busy} onclick={() => change("takeover")}>Pause</button>
      {:else}
        <button type="button" class="mini-btn" disabled={busy} onclick={() => change("resume")}>Resume</button>
      {/if}
      <button type="button" class="mini-btn" disabled={busy} onclick={() => change("revoke")}>Revoke</button>
    </div>
  {:else if loaded && !available}
    <p class="item-desc">No agent browser is set up on this host. Set OS_AGENT_BROWSER_EXECUTABLE and restart MSO to use this.</p>
  {:else if loaded && !editing}
    <p class="item-desc">Let this profile use one site you choose, in its own private browser. It cannot sign in or see your Browser app.</p>
    <div class="access-actions"><button type="button" class="mini-btn" onclick={() => { editing = true; }}>Grant access</button></div>
  {:else if loaded}
    <form class="access-form" onsubmit={submit}>
      <div class="field"><label for={`${uid}-project`}>Project ID</label><input id={`${uid}-project`} required maxlength="200" bind:value={project} /></div>
      <div class="field"><label for={`${uid}-url`}>Page address</label><input id={`${uid}-url`} type="url" required maxlength="2048" placeholder="https://staging.example.com/" bind:value={startUrl} /></div>
      <fieldset>
        <legend>Controls it may use</legend>
        {#each controls as control, index (control)}
          <div class="control-row">
            <select aria-label={`Control ${index + 1} type`} bind:value={control.role}>
              <option value="button">Button</option><option value="link">Link</option><option value="textbox">Text field</option>
            </select>
            <input aria-label={`Control ${index + 1} label`} required maxlength="128" placeholder="Exact label" bind:value={control.name} />
            <button type="button" class="mini-btn" aria-label={`Remove control ${index + 1}`} onclick={() => { controls.splice(index, 1); }}>Remove</button>
          </div>
        {/each}
        <button type="button" class="mini-btn" disabled={controls.length >= 32} onclick={() => { controls.push({ role: "button", name: "" }); }}>Add control</button>
      </fieldset>
      <label class="check-row"><input type="checkbox" bind:checked={navigate} /> Open other pages on this site</label>
      <label class="check-row"><input type="checkbox" bind:checked={keepState} /> Keep page storage between tasks</label>
      <div class="field">
        <label for={`${uid}-minutes`}>Ends after</label>
        <select id={`${uid}-minutes`} bind:value={minutes}>
          <option value={15}>15 minutes</option><option value={60}>1 hour</option><option value={480}>8 hours</option><option value={1440}>24 hours</option>
        </select>
      </div>
      <div class="access-actions">
        <button type="submit" class="mini-btn" disabled={busy}>Grant access</button>
        <button type="button" class="mini-btn" disabled={busy} onclick={() => { editing = false; error = null; }}>Cancel</button>
      </div>
    </form>
  {/if}
  {#if error}<p class="access-error" role="alert">{error}</p>{/if}
  {#if !loaded && !busy}<div class="access-actions"><button type="button" class="mini-btn" onclick={() => void send()}>Try again</button></div>{/if}
</section>
