<script lang="ts">
  import {
    IntegrationSetupSaveError,
    saveIntegrationSetup,
    type IntegrationSetupGrant,
  } from "./integrations-setup-api.ts";
  import { ApiError } from "./integrations-api.ts";
  import ProviderLogo from "./ProviderLogo.svelte";

  let {
    grant,
    onSaved,
    onCancel,
    onReopen,
  }: {
    grant: IntegrationSetupGrant;
    onSaved: (message: string) => void;
    onCancel: () => void;
    onReopen: () => Promise<void>;
  } = $props();
  // Field values live only in this component and are wiped on save, discard and unmount.
  let values = $state<Record<string, string>>({});
  let busy = $state(false);
  let error = $state("");
  let attempted = $state(false);
  let fieldError = $state<string>();
  let remainingAttempts = $state<number>();
  let attempts = $derived(remainingAttempts ?? grant.schema.remainingAttempts);
  let expired = $state(false);
  const controller = new AbortController();
  let visible = $state<Record<string, boolean>>({});
  let convexDeployment = $derived(grant.schema.provider === "convex" && grant.schema.methodId === "deployment");
  let missing = $derived(
    grant.schema.fields.filter((field) => field.required && !field.stored && !(values[field.key] ?? "").trim()),
  );
  function clearDraft() {
    values = {};
    visible = {};
  }
  $effect(() => () => { controller.abort(); clearDraft(); });
  $effect(() => {
    if (grant.schema.expiresAt <= 0) return;
    const timer = setTimeout(() => {
      expired = true;
      fieldError = undefined;
      error = "Setup expired. Reopen secure setup.";
      clearDraft();
    }, Math.max(0, grant.schema.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  });
  async function reopen() {
    busy = true;
    error = "";
    fieldError = undefined;
    try { await onReopen(); }
    catch (cause) {
      error = cause instanceof ApiError ? cause.message : "Could not reopen secure setup. Sign in to MSO as Owner and try again.";
    } finally { busy = false; }
  }
  function cancel() {
    clearDraft();
    error = "";
    onCancel();
  }
  async function submit() {
    if (busy || expired) return;
    attempted = true;
    error = "";
    fieldError = undefined;
    if (missing.length > 0) {
      error = `Fill in: ${missing.map((field) => field.label).join(", ")}.`;
      return;
    }
    busy = true;
    try {
      const result = await saveIntegrationSetup(grant.token, values, controller.signal);
      if (controller.signal.aborted) return;
      clearDraft();
      onSaved(result.verified
        ? `${grant.schema.title} verified and saved.`
        : `${grant.schema.title} saved. Verification is unavailable for this provider, so nothing was probed.`);
    } catch (cause) {
      if (controller.signal.aborted || expired) return;
      error = cause instanceof ApiError
        ? cause.message
        : "The secure setup request failed. The credential was not saved.";
      if (cause instanceof IntegrationSetupSaveError) {
        remainingAttempts = cause.remainingAttempts ?? remainingAttempts;
        expired = cause.reopen;
        fieldError = grant.schema.fields.some((field) => field.key === cause.field) ? cause.field : undefined;
        if (expired) clearDraft();
      }
    } finally {
      busy = false;
    }
  }
</script>

<section class="setup" aria-labelledby="setup-title">
  <header class="setup-header">
    <ProviderLogo providerId={grant.schema.provider} label={grant.schema.title} size="sm" />
    <div>
      <h3 id="setup-title">Connect {grant.schema.title}</h3>
      <p class="setup-meta">{grant.schema.label} · {grant.schema.user} / {grant.schema.connection}</p>
    </div>
  </header>
  <form class="setup-form" onsubmit={(event) => { event.preventDefault(); void submit(); }}>
    {#each grant.schema.fields as field (field.key)}
      {@const touched = !expired && (fieldError === field.key || (attempted && field.required && !field.stored && !(values[field.key] ?? "").trim()))}
      {#snippet credentialField()}
      <div class="field">
        <label for={`setup-${field.key}`}>
          {field.label}{field.required ? " *" : ""}
        </label>
        <div class="setup-input">
          <input
            id={`setup-${field.key}`}
            type={field.secret && !visible[field.key] ? "password" : "text"}
            autocomplete="off"
            spellcheck="false"
            maxlength="4096"
            disabled={expired}
            placeholder={field.secret && field.stored ? "Stored. Leave blank to keep it." : field.placeholder ?? ""}
            aria-invalid={touched}
            aria-describedby={`setup-help-${field.key}${fieldError === field.key ? ` setup-error-${field.key}` : ""}`}
            value={values[field.key] ?? ""}
            oninput={(event) => { values = { ...values, [field.key]: event.currentTarget.value }; }}
          />
          {#if field.secret}
            <button type="button" disabled={expired} aria-controls={`setup-${field.key}`}
              aria-label={`${visible[field.key] ? "Hide" : "Show"} ${field.label}`}
              onclick={() => { visible = { ...visible, [field.key]: !visible[field.key] }; }}>
              {visible[field.key] ? "Hide" : "Show"}
            </button>
          {/if}
        </div>
        <p class="setup-help" id={`setup-help-${field.key}`}>{field.description}</p>
        {#if error && fieldError === field.key}
          <p class="feedback error" id={`setup-error-${field.key}`} role="alert">{error}</p>
        {/if}
        {#if field.stored}<p class="setup-stored">A value is already stored for this field.</p>{/if}
      </div>
      {/snippet}
      {#if convexDeployment && field.key === "deploymentName"}
        <details class="setup-target" open={fieldError === field.key ? true : undefined}>
          <summary>Deployment name <span>{field.stored ? "Saved for this connection" : "Inferred from the key"}</span></summary>
          {@render credentialField()}
        </details>
      {:else}
        {@render credentialField()}
      {/if}
    {/each}

    {#if error && !fieldError}<p class="feedback error" role="alert">{error}</p>{/if}
    {#if !expired && attempts !== undefined}
      <p class="setup-help" role="status">{attempts} validation {attempts === 1 ? "attempt" : "attempts"} left</p>
    {/if}

    <div class="actions">
      {#if expired}
        <button type="button" class="primary" disabled={busy} onclick={() => void reopen()}>{busy ? "Opening setup…" : "Reopen secure setup"}</button>
      {:else}
        <button type="submit" class="primary" disabled={busy}>{busy ? "Verifying…" : "Verify & save"}</button>
      {/if}
      <button type="button" disabled={busy} onclick={cancel}>{expired ? "Close setup" : "Discard draft"}</button>
    </div>
  </form>
  {#if grant.schema.steps.length > 0}
    <details class="setup-steps">
      <summary>Where to get these credentials</summary>
      <ol>
        {#each grant.schema.steps as step}<li>{step}</li>{/each}
      </ol>
    </details>
  {/if}
</section>

<style>
  .setup { border: 1px solid var(--border); border-radius: var(--feature-panel-radius); padding: var(--feature-padding); background: var(--panel); overflow-wrap: anywhere; }
  .setup-header { display: flex; align-items: center; gap: var(--feature-gap); margin-bottom: var(--feature-gap); }
  .setup-header h3, .setup-meta { margin: 0; }
  .setup-meta { font-size: 0.8125rem; color: var(--muted); }
  .setup-steps, .setup-target { font-size: 0.8125rem; }
  .setup-steps { margin-top: var(--feature-gap); }
  .setup-target { border: 1px solid var(--border); border-radius: 0.375rem; padding-inline: var(--ui-control-padding); }
  .setup-target > .field { padding-bottom: var(--feature-gap); }
  summary { align-content: center; min-height: var(--ui-control-height); cursor: pointer; font-weight: 600; color: var(--text); }
  .setup-target summary span { margin-inline-start: 0.375rem; color: var(--muted); font-weight: 400; }
  .setup-steps ol { margin: 0.5rem 0 0; padding-left: 1.25rem; color: var(--muted); display: grid; gap: 0.25rem; }
  .setup-form { display: grid; gap: var(--feature-gap); min-width: 0; }
  .setup-input { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.375rem; }
  .setup-help { margin: 0; font-size: 0.75rem; color: var(--muted); }
  .setup-stored { margin: 0; font-size: 0.75rem; color: var(--ok); }
  .field input { width: 100%; min-width: 0; min-height: var(--ui-control-height); font-family: var(--font-mono); }
  .field input::placeholder { color: var(--muted); opacity: 1; }
  .field input[aria-invalid="true"] { border-color: var(--danger); }
  @container feature (max-width: 420px) {
    .actions button { flex: 1 1 100%; }
  }
</style>
