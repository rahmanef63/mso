<script lang="ts">
  import { fileDragPaths, fileDrop } from "../shell/file-drag.ts";
  import { tick } from "svelte";
  import "./ChatComposer.css";
  import PromptPicker from "./PromptPicker.svelte";
  import ComposerAttachment from "./ComposerAttachment.svelte";
  import ComposerRecipients from "./ComposerRecipients.svelte";
  import ComposerReview from "./ComposerReview.svelte";
  import ComposerModel from "./ComposerModel.svelte";
  import {
    defaultRecipient, draftScope, mention, messageText, needsReview, prepareAttempt, recipientKey, submissionProblem,
    type ComposerProps, type ComposerRecipient, type SendAttempt, type TextAttachment,
  } from "./composer";

  let {
    draft = $bindable(""), textareaEl = $bindable(), sessionKey, recipients = [defaultRecipient],
    models, modelsLoading, selectedModel, streaming, activeModeLabel, activeProfileId, profileModel,
    alfaSetup, onSelectModel, onClearMode, onSubmit, onStop, prompts = [], onPick,
  }: ComposerProps = $props();
  const uid = $props.id();
  const alfa = recipientKey(defaultRecipient);
  let choices = $state<Record<string, string>>({});
  let target = $derived(activeProfileId ? recipientKey({ kind: "agent", id: activeProfileId }) : choices[sessionKey] ?? alfa);
  let recipient = $derived(recipients.find((entry) => recipientKey(entry) === target));
  let scope = $derived(draftScope(sessionKey, target));
  let notes = $state<Record<string, string>>({});
  let content = $derived((target === alfa ? draft : notes[scope]) ?? "");
  let addressed = $derived(mention(content));
  let picker = $state<ReturnType<typeof PromptPicker>>();
  let menu = $state<ReturnType<typeof ComposerRecipients>>();
  let menuOpen = $state(false);
  let activeId = $state<string>();
  let width = $state(0);
  let file = $state<TextAttachment>();
  let reading = $state(false);
  let error = $state("");
  let pending = $state(false);
  let review = $state<string>();
  const attempts = new Map<string, SendAttempt>();
  let text = $derived(messageText(content, file));
  let problem = $derived(submissionProblem(recipient, text, !!file));
  let fingerprint = $derived(JSON.stringify([scope, recipient, selectedModel, activeModeLabel, profileModel, text]));
  let modelUnavailable = $derived(target === alfa && (modelsLoading || !models.some(m => m.ref === selectedModel)));
  let canSend = $derived(!modelUnavailable && !!text && !addressed && !problem && !streaming && !pending && !reading);

  $effect.pre(() => {
    void scope;
    menuOpen = reading = false;
    file = review = undefined;
    error = "";
    picker?.suggest("");
  });

  $effect(() => {
    void content;
    if (!textareaEl || !width) return;
    const input = textareaEl;
    const frame = requestAnimationFrame(() => {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    });
    return () => cancelAnimationFrame(frame);
  });

  function edit(value: string) {
    error = "";
    if (target === alfa) draft = value;
    else notes[scope] = value;
    menuOpen = !!mention(value);
    picker?.suggest(value);
  }

  function choose(item: ComposerRecipient) {
    if (pending || item.disabledReason) return;
    const next = recipientKey(item);
    if (addressed) {
      const { rest } = addressed;
      edit("");
      if (rest) {
        const key = draftScope(sessionKey, next);
        if (next === alfa) draft = append(draft, rest);
        else notes[key] = append(notes[key], rest);
      }
    }
    if (activeProfileId ? item.kind !== "agent" || item.id !== activeProfileId : activeModeLabel && item.kind !== "alfa") onClearMode();
    choices[sessionKey] = next;
    void tick().then(() => textareaEl?.focus({ preventScroll: true }));
  }

  function append(existing: string | undefined, value: string) {
    return existing?.trim() ? `${existing}\n${value}` : value;
  }

  function start(prompt: string) {
    if (pending) return;
    if (content === "/") edit("");
    if (target === alfa) return onPick?.(prompt);
    edit(append(content, prompt));
    textareaEl?.focus();
  }

  async function submit(confirmed = false) {
    if (!recipient || !canSend || menuOpen || (confirmed && review !== fingerprint)) return;
    if (!confirmed && needsReview(recipient, !!file)) {
      review = fingerprint;
      return;
    }
    const key = scope, session = sessionKey, selected = target;
    const attempt = prepareAttempt(fingerprint, attempts.get(key));
    attempts.set(key, attempt);
    pending = true;
    review = undefined;
    error = "";
    try {
      const accepted = await onSubmit({ recipient: { ...recipient }, text, confirmed, requestId: attempt.requestId });
      if (!accepted) {
        if (scope === key) error = "Delivery could not be confirmed. Check the conversation before retrying.";
        return;
      }
      attempts.delete(key);
      delete notes[key];
      if (selected !== alfa) {
        choices[session] = alfa;
        if (scope === key && activeProfileId) onClearMode();
      }
      if (scope === key) file = undefined;
    } catch {
      if (scope === key) error = "Delivery could not be confirmed. Check the conversation before retrying.";
    } finally {
      pending = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || menu?.navigate(event)) return;
    if (event.key === "Enter" && !event.shiftKey && !matchMedia("(pointer: coarse)").matches) {
      event.preventDefault();
      if (addressed) menuOpen = true;
      else if (!event.repeat) void submit();
    }
  }
</script>

{#if target === alfa}{@render alfaSetup?.()}{/if}
<form class="composer-shell" aria-label="Message composer" aria-busy={pending || reading}
  onsubmit={(event) => { event.preventDefault(); void submit(); }}
  use:fileDrop={{ anywhere: true, accepts: () => !pending, onFiles: (drag) => { edit([content.trimEnd(), ...fileDragPaths(drag)].filter(Boolean).join("\n")); textareaEl?.focus(); } }}>
  {#if activeModeLabel || target !== alfa}
    <button type="button" class="mode-clear" disabled={pending} onclick={() => { onClearMode(); choices[sessionKey] = alfa; }}
      aria-label="Return to AI Alfa" title="Return to AI Alfa">
      <span>{target === alfa ? activeModeLabel : `@${recipient?.label ?? "Unavailable"}`}</span>
      <svg width="16" height="16" aria-hidden="true"><use href="#g-xmark" /></svg>
    </button>
  {/if}
  {#if file}
    <button type="button" class="mode-clear" disabled={pending} onclick={() => { file = undefined; error = ""; }}
      aria-label="Remove attachment" title="Remove attachment">
      <span>{file.name}</span><svg width="16" height="16" aria-hidden="true"><use href="#g-xmark" /></svg>
    </button>
  {/if}
  {#if error || problem}<p role="alert">{error || problem}</p>
  {:else if reading || pending}<p role="status">{reading ? "Reading attachment..." : "Sending..."}</p>
  {:else if addressed && !menuOpen}<p role="status">Choose a recipient with @ before sending.</p>{/if}
  <div class="composer-bar">
    {#if recipient && recipient.kind !== "peer"}
      {#key scope}<ComposerAttachment bind:file bind:reading bind:error disabled={pending || !!problem} />{/key}
    {/if}
    <label for={`${uid}-prompt`} class="sr-only">Message {recipient?.label ?? "recipient"}</label>
    <span class="sr-only" id={`${uid}-help`}>Start with @ to choose a recipient.{onPick ? " Type / for suggested prompts." : ""}</span>
    <textarea bind:this={textareaEl} bind:clientWidth={width} id={`${uid}-prompt`} class="composer-input" aria-describedby={`${uid}-help`}
      rows="1" value={content} readonly={pending} onkeydown={handleKeydown} oninput={(e) => edit(e.currentTarget.value)}
      aria-autocomplete="list" aria-activedescendant={activeId} aria-controls={menuOpen ? uid : undefined}
      placeholder={width < 145 ? "Message" : target === alfa ? "Message Alfa or @" : recipient?.kind === "owner" ? "Note to self" : "Write a message"}></textarea>
    <ComposerRecipients bind:this={menu} bind:open={menuOpen} bind:activeId listId={uid} {recipients}
      value={target} {textareaEl} query={addressed?.query ?? ""} disabled={pending} onChoose={choose} />
    <div class="composer-tools" inert={pending}>
      {#if onPick}<PromptPicker bind:this={picker} {prompts} onPick={start} />{/if}
      {#if target === alfa}
        <ComposerModel {models} {modelsLoading} {selectedModel} disabled={streaming || pending} {onSelectModel} />
      {:else if profileModel}
        <span class="profile-model" title={profileModel}>{profileModel}</span>
      {/if}
    </div>
    {#if streaming}
      <button type="button" class="send-action" onclick={onStop} aria-label="Stop" title="Stop response">
        <span class="stop-square" aria-hidden="true"></span>
      </button>
    {:else}
      <button type="submit" class="send-action" disabled={!canSend || menuOpen} aria-label="Send message" title="Send message">
        <svg width="23" height="23" aria-hidden="true"><use href="#g-arrowup" /></svg>
      </button>
    {/if}
  </div>
</form>
{#if recipient && canSend && review === fingerprint}
  <ComposerReview {recipient} {text} attached={!!file} onCancel={() => review = undefined} onConfirm={() => void submit(true)} />
{/if}
