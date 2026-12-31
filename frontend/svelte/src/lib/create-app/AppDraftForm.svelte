<script lang="ts">
  import type { LaunchMode, TileCategory } from "./create-app-draft.ts";
  import { LAUNCH_MODES, TILE_CATEGORIES, slugifyAppId, tileGlyphPath } from "./create-app-draft.ts";

  let {
    appId, title, description, url, mode, categoryId, issues, touched,
    onCategorySelect, onModeSelect, onChange,
  }: {
    appId: string;
    title: string;
    description: string;
    url: string;
    mode: LaunchMode;
    categoryId: string;
    issues: { field: string; message: string }[];
    touched: boolean;
    onCategorySelect: (id: string) => void;
    onModeSelect: (mode: LaunchMode) => void;
    onChange: (field: "id" | "title" | "description" | "url", value: string) => void;
  } = $props();
  const uid = $props.id();

  let category = $derived(TILE_CATEGORIES.find((c: TileCategory) => c.id === categoryId) ?? TILE_CATEGORIES[0]!);
  let slug = $derived(slugifyAppId(appId || title));
  let issueOf = $derived((field: string) => issues.find((issue) => issue.field === field)?.message ?? null);

</script>

<div class="ca-builder">
  <div class="ca-preview" style={`--tile-accent:${category.accent};`}>
    <div class="ca-tile" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
        stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        <path d={tileGlyphPath(category)}></path>
      </svg>
    </div>
    <div class="ca-preview-meta">
      <strong>{title.trim() || "New app"}</strong>
      <span class="ca-mono">/apps/{slug || "untitled"}</span>
      <span class="ca-preview-cat">{category.label}</span>
    </div>
  </div>

  <div class="ca-field field">
    <label for={`${uid}-title`}>Title</label>
    <input id={`${uid}-title`} type="text" value={title} placeholder="Analytics Portal" autocomplete="off"
      oninput={(event) => onChange("title", event.currentTarget.value)}
      aria-errormessage={touched && issueOf("title") ? `${uid}-title-error` : undefined}
      aria-invalid={touched && issueOf("title") ? "true" : undefined} />
    {#if touched && issueOf("title")}<span id={`${uid}-title-error`} class="ca-error">{issueOf("title")}</span>{/if}
  </div>

  <div class="ca-field field">
    <label for={`${uid}-id`}>App ID</label>
    <input id={`${uid}-id`} type="text" value={appId} placeholder="analytics-portal" autocomplete="off"
      oninput={(event) => onChange("id", event.currentTarget.value)}
      aria-errormessage={touched && issueOf("id") ? `${uid}-id-error` : undefined}
      aria-invalid={touched && issueOf("id") ? "true" : undefined} aria-describedby={`${uid}-id-hint`} />
    <span id={`${uid}-id-hint`} class="ca-hint">
      {slug ? `Resolves to ${slug}` : "Lowercase letters, digits, hyphens. Derived from the title when left blank."}
    </span>
    {#if touched && issueOf("id")}<span id={`${uid}-id-error`} class="ca-error">{issueOf("id")}</span>{/if}
  </div>

  <div class="ca-field field">
    <label for={`${uid}-desc`}>Description</label>
    <input id={`${uid}-desc`} type="text" value={description} placeholder="Launcher summary"
      oninput={(event) => onChange("description", event.currentTarget.value)}
      aria-errormessage={touched && issueOf("description") ? `${uid}-desc-error` : undefined}
      aria-invalid={touched && issueOf("description") ? "true" : undefined} />
    <span class="ca-hint">{description.trim().length} / 240 characters</span>
    {#if touched && issueOf("description")}<span id={`${uid}-desc-error`} class="ca-error">{issueOf("description")}</span>{/if}
  </div>

  <div class="ca-field field">
    <label for={`${uid}-url`}>Launch URL</label>
    <input id={`${uid}-url`} type="url" value={url} placeholder="https://app.example.com/" autocomplete="off"
      oninput={(event) => onChange("url", event.currentTarget.value)}
      aria-errormessage={touched && issueOf("url") ? `${uid}-url-error` : undefined}
      aria-invalid={touched && issueOf("url") ? "true" : undefined} />
    {#if touched && issueOf("url")}<span id={`${uid}-url-error`} class="ca-error">{issueOf("url")}</span>{/if}
  </div>

  <div class="ca-field field">
    <span class="ca-legend" id={`${uid}-category`}>Tile category (preview only)</span>
    <div class="ca-cats" role="radiogroup" aria-labelledby={`${uid}-category`}>
      {#each TILE_CATEGORIES as option (option.id)}
        <label>
          <input type="radio" name="category" checked={categoryId === option.id} onchange={() => onCategorySelect(option.id)} />
          <span class="ca-swatch" style={`background:${option.accent};`} aria-hidden="true"></span>
          {option.label}
        </label>
      {/each}
    </div>
  </div>

  <div class="ca-field field">
    <span class="ca-legend" id={`${uid}-mode`}>Launch mode</span>
    <div class="ca-modes" role="radiogroup" aria-labelledby={`${uid}-mode`}>
      {#each LAUNCH_MODES as option (option.id)}
        <label>
          <input type="radio" name="launch" checked={mode === option.id} onchange={() => onModeSelect(option.id)} />
          <span><strong>{option.label}</strong><span class="ca-hint">{option.hint}</span></span>
        </label>
      {/each}
    </div>
  </div>
</div>

<style>
  .ca-builder { display: grid; gap: 0.75rem; align-content: start; min-width: 0; }
  .ca-preview { display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); background: var(--surface); }
  .ca-tile {
    display: grid; place-items: center; width: 3rem; height: 3rem; border-radius: var(--feature-panel-radius);
    background: var(--tile-accent, var(--accent)); color: #fff; flex: 0 0 auto;
  }
  .ca-preview-meta { display: grid; gap: 0.125rem; min-width: 0; }
  .ca-preview-meta strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ca-preview-cat { font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); }
  .ca-mono { font-family: var(--font-mono); font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .ca-field { display: grid; gap: 0.25rem; min-width: 0; }
  .ca-field label, .ca-legend { font-size: 0.875rem; font-weight: 600; }
  .ca-field input:not([type="radio"]) { min-width: 0; width: 100%; min-height: var(--ui-control-height); }
  .ca-field input[type="url"] { background: var(--feature-panel); border: var(--feature-rule); }
  .ca-field input[aria-invalid="true"] { border-color: var(--danger); }
  .ca-hint { font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .ca-error { font-size: 0.75rem; color: var(--danger); overflow-wrap: anywhere; }
  .ca-cats, .ca-modes { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr)); gap: .375rem; }
  .ca-cats label, .ca-modes label {
    min-height: var(--ui-control-height);
    display: flex; gap: .5rem; align-items: center; padding: .5rem; min-width: 0; overflow-wrap: anywhere;
    background: var(--feature-panel); border: var(--feature-rule); border-radius: var(--ui-control-radius);
    font-weight: 400; cursor: pointer;
  }
  .ca-cats label:has(:checked), .ca-modes label:has(:checked) { border-color: var(--accent); }
  .ca-cats input, .ca-modes input { flex: none; margin: 0; }
  .ca-swatch { width: .75rem; height: .75rem; border-radius: 50%; flex: none; }
  .ca-modes .ca-hint { display: block; }
  .ca-cats label, .ca-modes label { transition: background-color var(--dur-fast) var(--ease-standard); }
  input:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
