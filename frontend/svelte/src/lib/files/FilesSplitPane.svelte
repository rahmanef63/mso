<script lang="ts">
  import type { FsEntryMeta } from "./files-api.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import type { SplitDirectory } from "./split-directory.svelte.ts";
  import { joinFsPath } from "./files-path-utils.ts";
  import { matchFilesShortcut, isEditableTarget } from "./files-shortcuts.ts";
  import { focusEntryRow } from "./files-entry-focus.ts";
  import { marqueeSelect } from "../shell/marquee-select.ts";
  import FilesSplitToolbar from "./FilesSplitToolbar.svelte";
  import FilesEntryPane from "./FilesEntryPane.svelte";
  import FilesZipPanel from "./FilesZipPanel.svelte";
  import FilesFeedback from "./FilesFeedback.svelte";

  let { uid, pane, variant, primaryPath, primarySelectedNames, active, tapOpens, splitDirection,
    onFocusPane, onToggleDirection, onTransferFromPrimary, onTransferToPrimary, onParkEntries,
    previewPath, onPreviewFile, onClose, draftHeld, onCopyPath, onMutated, onRenamed }: {
    uid: string; pane: SplitDirectory; variant: FilesPresentation; primaryPath: string;
    primarySelectedNames: readonly string[]; active: boolean; tapOpens: boolean;
    splitDirection: "horizontal" | "vertical"; onFocusPane: () => void;
    onToggleDirection: () => void; onClose: () => void; draftHeld: () => boolean;
    onTransferFromPrimary: (mode: "copy" | "move", destDir: string) => void;
    onTransferToPrimary: (mode: "copy" | "move", fromDir: string, names: string[]) => void;
    onParkEntries: (dirPath: string, entries: FsEntryMeta[]) => void;
    previewPath: string | null; onPreviewFile: (path: string, entry: FsEntryMeta) => void;
    onCopyPath: (path: string) => void; onMutated: () => void;
    onRenamed: (dir: string, from: string, to: string) => void;
  } = $props();

  let view = $derived(pane.view), picked = $derived([...pane.selected]);
  let menu = $state<string | null>(null), rename = $state<string | null>(null), draft = $state("");
  let remove = $state<string | null>(null), zip = $state<string | null>(null);
  let bar: ReturnType<typeof FilesSplitToolbar>, region: HTMLElement;
  let opener: { path: string; button: HTMLElement } | undefined;
  $effect(() => {
    if (view.kind !== "ready") menu = rename = remove = zip = null;
  });
  $effect(() => {
    if (opener?.button.isConnected) {
      if (previewPath === null) opener.button.focus();
      else if (previewPath === opener.path) opener.button.scrollIntoView({ block: "nearest" });
    }
    if (previewPath !== opener?.path) opener = undefined;
  });

  function preview(path: string, entry?: FsEntryMeta) {
    if (!entry || draftHeld()) return;
    const button = [...region.querySelectorAll<HTMLElement>("[data-entry-open]")].find(el => el.dataset.entryOpen === entry.name);
    if (button) opener = { path, button };
    onPreviewFile(path, entry);
  }

  function startRename(name: string) {
    if (draftHeld()) return;
    remove = null;
    rename = draft = name;
  }

  async function mutate(name: string, deleting: boolean) {
    if (draftHeld()) return;
    const path = view.path, to = draft.trim();
    const ok = await (deleting ? pane.ctrl?.removeEntry(name) : pane.ctrl?.renameEntry(name, draft));
    if (!ok) return;
    if (!deleting && name !== to) onRenamed(path, name, to);
    rename = remove = null;
    if (path === primaryPath) onMutated();
  }

  function parkSelected() {
    onParkEntries(view.path, pane.entries.filter(entry => pane.selected.has(entry.name)));
    pane.select([]);
  }

  function keyboard(event: KeyboardEvent) {
    if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
    const action = matchFilesShortcut({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
      altKey: event.altKey, shiftKey: event.shiftKey, inEditable: isEditableTarget(event.target) });
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a" && !event.shiftKey && !event.altKey
        && variant === "finder" && !isEditableTarget(event.target)) pane.select(pane.entries.map(e => e.name));
    else if (action === "focusFilter") void bar.search();
    else if (action === "back" || action === "forward") pane.step(action === "back" ? -1 : 1);
    else if (action === "parent") pane.up();
    else if (action === "toggleHidden") pane.hidden = !pane.hidden;
    else if (action === "escape" && !previewPath) pane.select([]);
    else if (action === "renameOrBatch") {
      if (picked.length === 1) startRename(picked[0]);
    } else if (action === "cursorDown" || action === "cursorUp") {
      const start = event.target.dataset.entryOpen ?? pane.anchor;
      const i = pane.entries.findIndex(e => e.name === start);
      const entry = pane.entries[Math.max(0, Math.min(pane.entries.length - 1, i + (action === "cursorUp" ? -1 : 1)))];
      if (entry) { pane.select([entry.name]); void focusEntryRow(event, entry.name); }
    } else if (action === "activateSelected" || action === "quickLook") {
      if (event.target.closest("button, a")) return;
      const item = pane.entries.find(e => e.name === pane.anchor);
      if (item) pane.activate(item, undefined, tapOpens, preview);
    } else return;
    event.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_click_events_have_key_events -->
<section class="split-pane" bind:this={region} class:is-active={active} aria-label="Secondary split pane"
  data-split-pane data-no-marquee tabindex="-1" data-drop-dir={view.kind === "ready" ? view.path : undefined}
  use:marqueeSelect={{ item: "[data-entry-row]", attr: "data-entry-row", handle: "[data-drag-handle]", selected: () => pane.selected, onSelect: pane.select }}
  onfocusin={onFocusPane} onkeydown={keyboard} onclick={() => { menu = null; onFocusPane(); }}>
  <FilesSplitToolbar {pane} bind:this={bar} vertical={splitDirection === "vertical"} {onToggleDirection} {onClose} />
  <div class="entry-pane split-contents">
    {#if view.kind === "loading"}
      <p class="files-status" role="status">Loading split folder...</p>
    {:else if view.kind === "error"}
      <div class="feedback error" role="alert">
        <p>{view.message}</p>
        <button type="button" onclick={() => void pane.ctrl?.refresh()}>Retry</button>
      </div>
    {:else}
      <FilesFeedback notice={view.notice} error={view.actionError} onDismiss={() => pane.ctrl?.clearFeedback()} />
      {#if zip}<FilesZipPanel uid={uid + "-split"} basePath={view.path} names={[zip]} onClose={() => { zip = null; }} />{/if}
      {#if pane.entries.length}
        <FilesEntryPane mode={pane.mode} listing={view.entries} {variant} uid={uid + "-split"} showHidden={pane.hidden}
          entries={pane.entries} dirPath={view.path} busy={view.busy} selectedName={pane.anchor} selectedNames={pane.selected}
          previewName={null} {previewPath} openMenuName={menu} renamingName={rename} bind:renameDraft={draft}
          confirmDeleteName={remove} sortField={pane.field} sortDir={pane.direction} onSortColumn={pane.sort}
          onToggleSelect={pane.toggle} onToggleSelectAll={() => pane.select(picked.length === pane.entries.length ? [] : pane.entries.map(e => e.name))}
          onActivate={(e, event) => pane.activate(e, event, tapOpens, preview)} onSelectNames={pane.select} {tapOpens}
          onNavigatePath={pane.navigate} onPreviewPath={preview} onPreview={(e) => preview(joinFsPath(view.path, e.name), e)}
          onToggleMenu={(n) => { menu = menu === n ? null : n; }} onCloseMenu={() => { menu = null; }}
          onStartRename={startRename} onSubmitRename={(n) => void mutate(n, false)} onCancelRename={() => { rename = null; }}
          {onCopyPath} onZipEntry={(n) => { zip = n; }} onStartDelete={(n) => { if (!draftHeld()) { rename = null; remove = n; } }}
          onConfirmDelete={(n) => void mutate(n, true)} onCancelDelete={() => { remove = null; }} />
      {:else}
        <p class="empty-msg">{pane.query ? "No matching entries" : "Empty folder"}</p>
      {/if}
    {/if}
  </div>
  {#if view.kind === "ready" && (primarySelectedNames.length > 0 || picked.length > 0)}
    <div class="split-transfer-bar">
      {#if primarySelectedNames.length > 0 && view.path !== primaryPath}
        <button
          type="button"
          class="compact-btn primary"
          onclick={() => onTransferFromPrimary("move", view.path)}
        >
          Move {primarySelectedNames.length} here
        </button>
        <button
          type="button"
          class="compact-btn"
          onclick={() => onTransferFromPrimary("copy", view.path)}
        >
          Copy {primarySelectedNames.length} here
        </button>
      {/if}
      {#if picked.length > 0}
        {#if view.path !== primaryPath}
          <button
            type="button"
            class="compact-btn"
            onclick={() => onTransferToPrimary("move", view.path, picked)}
          >
            Move {picked.length} to primary
          </button>
          <button
            type="button"
            class="compact-btn"
            onclick={() => onTransferToPrimary("copy", view.path, picked)}
          >
            Copy {picked.length} to primary
          </button>
        {/if}
        <button type="button" class="compact-btn" onclick={parkSelected}>Park ({picked.length})</button>
      {/if}
    </div>
  {/if}

</section>
