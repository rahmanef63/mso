<script lang="ts">
  import "./SettingsApp.css";
  import "./SettingsNavigation.css";
  import "./SettingsTouch.css";
  import ModelsNavigation from "./ModelsNavigation.svelte";
  import { onMount, tick, untrack } from "svelte";
  import NoMatches from "../shell/NoMatches.svelte";
  import { fly } from "svelte/transition";
  import {
    createPrefsController,
    isSafeQuicklinkUrl,
    parseAccent,
    type PrefTweaks,
    type PrefsState,
    type Quicklink,
    type ThemeMode,
  } from "./prefs-api.ts";
  import AccountOnboardingCard from "../auth/AccountOnboardingCard.svelte";
  import SoftwareUpdateCard from "./SoftwareUpdateCard.svelte";
  import AuditLogCard from "./AuditLogCard.svelte";
  import AiModelsSection from "./AiModelsSection.svelte";
  import McpSection from "./McpSection.svelte";
  import A2ASection from "./A2ASection.svelte";
  import AccountAvatarCard from "./AccountAvatarCard.svelte";
  import AutoLockCard from "./AutoLockCard.svelte";
  import {
    filterSections,
    sectionById,
    SETTINGS_SECTIONS,
    type SettingsSectionId,
  } from "./settings-sections.ts";
  import { parseAutoLockMinutes, type AutoLockMinutes } from "./settings-autolock.ts";
  import MemorySection from "./MemorySection.svelte";
  import SystemSection from "./SystemSection.svelte";
  import AboutSection from "./AboutSection.svelte";
  import ThemePresetGallery from "./ThemePresetGallery.svelte";
  import LiveWallpaperRows from "./LiveWallpaperRows.svelte";
  import { normalizeLiveWallpaper, type LiveWallpaperId } from "./live-wallpaper-prefs.ts";
  import WindowsSettings from "./WindowsSettings.svelte";
  import AppleSegmented from "../shell/AppleSegmented.svelte";
  import AppleAccentPicker from "../shell/AppleAccentPicker.svelte";
  import AppleSwitch from "../shell/AppleSwitch.svelte";
  import { openSelectMenu } from "../shell/os-choice-menu.ts";
  import { saveThemePreset } from "./theme-presets.ts";
  import { CHROME_PROFILES, isChromeChoice, type ChromeChoice, type ChromeProfile } from "../shell/chrome-profile.ts";
  import { designProfileFor, type MobileNavSpec } from "../shell/shell-design.ts";
  import {
    applyAppearanceToDom,
    buildShellTweaksPatch,
    DEFAULT_SHELL_PREFS,
    isDesktopShell,
    isDockPosition,
    isDockVisibility,
    isIosStyleVariant,
    isMobileShell,
    type ShellPrefs,
  } from "../shell/shell-prefs-store.ts";
  import { isWallpaperId, WALLPAPERS, type WallpaperId } from "../shell/wallpaper-store.ts";
  import { getWinState, setWinState } from "../shell/window-feature-state.ts";

  const THEME_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];

  let {
    winId,
    role = null,
    deviceLabel = null,
    resolvedChrome = "macos",
    shellPrefs = { ...DEFAULT_SHELL_PREFS },
    wallpaper = "auto",
    onShellPrefsChange,
    onAccentChange,
    onWallpaperChange,
    onThemeChange,
    onMobileNavChange,
  }: {
    winId?: string;
    role?: "viewer" | "operator" | "owner" | null;
    deviceLabel?: string | null;
    resolvedChrome?: ChromeProfile;
    shellPrefs?: ShellPrefs;
    wallpaper?: WallpaperId;
    onShellPrefsChange?: (prefs: ShellPrefs) => void;
    onAccentChange?: (accent: string) => void;
    onWallpaperChange?: (w: WallpaperId) => void;
    onThemeChange?: (theme: string) => void;
    onMobileNavChange?: (nav: MobileNavSpec | null) => void;
  } = $props();

  let design = $derived(designProfileFor(resolvedChrome));
  let navMode = $derived(design.settingsNavigation);
  let isMobileStack = $derived(navMode === "ios-stack" || navMode === "android-list");

  let activeSection = $state(untrack(() => getWinState<SettingsSectionId | null>(winId, "settings.section", null)));
  let query = $state("");
  let sidebarOpen = $state(false);
  let settingsRoot: HTMLElement;
  let view = $state<PrefsState>({ kind: "loading" });
  let newTitle = $state("");
  let newUrl = $state("");
  let formError = $state<string | null>(null);
  let confirmRemoveId = $state<string | null>(null);
  let lastNotifiedTheme: string | null = null;
  let controller: ReturnType<typeof createPrefsController> | undefined;
  let mounted = false;

  let isOwner = $derived(role === "owner");
  let tweaks = $derived<PrefTweaks>(view.kind === "ready" ? (view.prefs.tweaks ?? {}) : {});
  // Evaluate on every push/pop so a changed preference takes effect immediately.
  function paneSlide(x: number) {
    const reduce = document.documentElement.dataset.reducedMotion === "true"
      || matchMedia("(prefers-reduced-motion: reduce)").matches;
    return { x: reduce ? 0 : x, duration: reduce ? 0 : 220 };
  }

  let themeMode = $derived<ThemeMode>(
    tweaks.theme === "light" || tweaks.theme === "dark" ? tweaks.theme : "system",
  );
  let activeWallpaper = $derived<WallpaperId>(
    isWallpaperId(tweaks.wallpaper) ? tweaks.wallpaper : wallpaper,
  );
  let reducedMotion = $derived<boolean>(Boolean(tweaks.reducedMotion));
  let reduceGlass = $derived<boolean>(Boolean(tweaks.reduceGlass));
  let highContrast = $derived<boolean>(Boolean(tweaks.highContrast));
  let activeAccent = $derived(parseAccent(tweaks.accent) ?? "#0a84ff");
  let quicklinks = $derived<Quicklink[]>(view.kind === "ready" ? (view.prefs.quicklinks ?? []) : []);

  let filteredSections = $derived(filterSections(query));
  const groupTitles: Partial<Record<SettingsSectionId, string>> = {
    appearance: "Personalization",
    models: "Agents and tools",
    system: "System and account",
  };

  let effectiveDesktopSection = $derived<SettingsSectionId>(activeSection ?? "appearance");
  let activeMeta = $derived(sectionById(isMobileStack ? activeSection : effectiveDesktopSection));
  let themeModeLabel = $derived(
    themeMode === "light" ? "Light" : themeMode === "dark" ? "Dark" : "System",
  );
  let roleLabel = $derived(role ? role[0].toUpperCase() + role.slice(1) : null);
  let updateChannelLabel = $derived(
    view.kind === "ready"
      ? (view.prefs.updates?.channel === "main" ? "Main" : "Stable")
      : null,
  );
  let sectionValues = $derived<Partial<Record<SettingsSectionId, string>>>({
    appearance: themeModeLabel,
    account: roleLabel ?? undefined,
    updates: updateChannelLabel ?? undefined,
  });

  function openSearchResult(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.isComposing || !query.trim()) return;
    const first = filteredSections[0];
    if (first) {
      event.preventDefault();
      void selectSection(first.id);
    }
  }

  async function toggleNavigation(open: boolean) {
    sidebarOpen = open;
    await tick();
    settingsRoot?.querySelector<HTMLElement>(open ? "#desktop-settings-search" : ".narrow-nav-toggle")?.focus();
  }

  async function selectSection(next: SettingsSectionId | null) {
    const previous = activeSection;
    const fromNarrowNav = sidebarOpen;
    activeSection = next;
    sidebarOpen = false;
    setWinState(winId, "settings.section", next);
    await tick();
    if (!settingsRoot) return;
    settingsRoot.querySelector(".split-detail")?.scrollTo(0, 0);
    if (navMode === "dashboard-tabs") settingsRoot.closest(".win-body")?.scrollTo(0, 0);
    if (navMode === "macos-sidebar") {
      // A section can switch between split and single-pane without resizing the window.
      const toggle = settingsRoot.querySelector<HTMLButtonElement>(".narrow-nav-toggle");
      if (toggle?.getClientRects().length) toggle.focus();
      else if (fromNarrowNav) settingsRoot.querySelector<HTMLElement>('[data-settings-section][aria-current="page"]')?.focus();
    }
    if (isMobileStack) {
      const target = next ? ".ios-detail-pane,.m3-detail-pane" : `[data-settings-section="${previous}"]`;
      if (next) settingsRoot.closest(".win-body")?.scrollTo(0, 0);
      settingsRoot.querySelector<HTMLElement>(target)?.focus();
    }
  }

  $effect(() => {
    const mobile = isMobileStack;
    const section = activeSection;
    untrack(() => {
      if (!onMobileNavChange) return;
      if (mobile && section) {
        const meta = sectionById(section);
        onMobileNavChange({
          title: meta.label,
          backLabel: "Settings",
          onBack: () => selectSection(null),
        });
      } else {
        onMobileNavChange(null);
      }
    });
  });

  function notifyTheme(theme: ThemeMode) {
    if (lastNotifiedTheme !== theme) {
      lastNotifiedTheme = theme;
      onThemeChange?.(theme);
    }
  }

  export function refresh() {
    confirmRemoveId = null;
    formError = null;
    void controller?.refresh();
  }

  async function savePatch(patch: PrefTweaks, after?: () => void) {
    if (!isOwner) return;
    if (await controller?.saveTweaks(patch)) after?.();
  }

  async function updateShell(next: ShellPrefs) {
    if (view.kind !== "ready" || view.saving) return;
    if (isOwner) await savePatch(buildShellTweaksPatch(next, tweaks));
    if (mounted) onShellPrefsChange?.(next);
  }

  function onSettingsChoice(event: MouseEvent) {
    const hit = (event.target as HTMLElement | null)?.closest?.(".os-choice-hit");
    if (!hit) return;
    const select = hit.parentElement?.querySelector("select");
    if (!(select instanceof HTMLSelectElement) || select.disabled) return;
    const apply = {
      "settings-desktop-shell": handleDesktopShell,
      "settings-mobile-shell": handleMobileShell,
      "settings-shell-override": handleOverrideShell,
      "settings-ios-style": handleIosStyle,
      "settings-dock-position": handleDockPosition,
      "settings-dock-visibility": handleDockVisibility,
      "settings-wallpaper": handleWallpaperChange,
    }[select.id];
    if (!apply) return;
    event.preventDefault();
    openSelectMenu(select, apply);
  }

  function handleDesktopShell(event: Event) {
    const val = (event.currentTarget as HTMLSelectElement).value;
    if (isDesktopShell(val)) updateShell({ ...shellPrefs, desktop: val });
  }

  function handleMobileShell(event: Event) {
    const val = (event.currentTarget as HTMLSelectElement).value;
    if (isMobileShell(val)) updateShell({ ...shellPrefs, mobile: val, override: "auto" });
  }

  function handleOverrideShell(event: Event) {
    const val = (event.currentTarget as HTMLSelectElement).value;
    if (isChromeChoice(val)) updateShell({ ...shellPrefs, override: val });
  }

  function handleIosStyle(event: Event) {
    const val = (event.currentTarget as HTMLSelectElement).value;
    if (isIosStyleVariant(val)) updateShell({ ...shellPrefs, iosStyle: val });
  }

  function handleDockPosition(event: Event) {
    const val = (event.currentTarget as HTMLSelectElement).value;
    if (isDockPosition(val)) updateShell({ ...shellPrefs, dockPosition: val });
  }

  function handleDockVisibility(event: Event) {
    const val = (event.currentTarget as HTMLSelectElement).value;
    if (isDockVisibility(val)) updateShell({ ...shellPrefs, dockVisibility: val });
  }

  function handleShellToggle(
    key: "dockGrouped" | "menuBarStats" | "menuBarAiUsage",
    checked: boolean,
  ) {
    if (key === "menuBarAiUsage" && !isOwner) return;
    return updateShell({ ...shellPrefs, [key]: checked });
  }

  function handlePresetSelect(presetName: string | null) {
    if (isOwner && controller) void saveThemePreset(controller, tweaks, presetName);
  }

  function handleLiveWallpaperSelect(choice: LiveWallpaperId | null) {
    void savePatch({ liveWallpaper: choice === null ? null : { kind: "component", id: choice } });
  }

  function handleThemeChange(nextTheme: ThemeMode) {
    void savePatch({ theme: nextTheme }, () => {
      applyAppearanceToDom({ theme: nextTheme });
      notifyTheme(nextTheme);
    });
  }

  function handleAccentChange(hex: string) {
    const accent = parseAccent(hex);
    if (accent) void savePatch({ accent }, () => onAccentChange?.(accent));
  }

  function handleWallpaperChange(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const val = select.value;
    select.value = activeWallpaper;
    if (!isWallpaperId(val)) return;
    setWallpaper(val);
  }

  function setWallpaper(id: WallpaperId) {
    void savePatch({ wallpaper: id }, () => onWallpaperChange?.(id));
  }

  function handleA11yToggle(key: "reduceGlass" | "highContrast" | "reducedMotion", checked: boolean) {
    return savePatch({ [key]: checked }, () => applyAppearanceToDom({ [key]: checked }));
  }

  function handleAutoLockChange(minutes: AutoLockMinutes) {
    if (!isOwner) return;
    void controller?.setAutoLock(minutes);
  }

  async function handleAddQuicklink(event: SubmitEvent) {
    event.preventDefault();
    formError = null;
    if (!isSafeQuicklinkUrl(newUrl)) {
      formError = "Enter a valid http:// or https:// URL.";
      return;
    }
    if (await controller?.addQuicklink(newTitle, newUrl)) {
      newTitle = "";
      newUrl = "";
    }
  }

  function confirmRemove(id: string) {
    confirmRemoveId = null;
    void controller?.removeQuicklink(id);
  }

  onMount(() => {
    mounted = true;
    const followAlfa = () => {
      if (location.pathname === "/settings" && history.state?.settingsSection === "models") {
        query = "";
        void selectSection("models");
      }
    };
    window.addEventListener("popstate", followAlfa);
    followAlfa();
    controller = createPrefsController((next) => {
      if (next.kind !== "ready") confirmRemoveId = null;
      else if (next.prefs.tweaks?.theme) notifyTheme(next.prefs.tweaks.theme);
      view = next;
    });
    void controller.refresh();
    return () => {
      window.removeEventListener("popstate", followAlfa);
      mounted = false;
      onMobileNavChange?.(null);
      controller?.dispose();
    };
  });
</script>

{#snippet sectionContent(section: SettingsSectionId)}
  {#if section === "account"}
    <div class="detail-body">
      <AccountOnboardingCard {role} {deviceLabel} />
      <AccountAvatarCard {role} />
      <AutoLockCard
        {role}
        minutes={parseAutoLockMinutes(tweaks.autoLockMinutes)}
        ready={view.kind === "ready"}
        saving={view.kind === "ready" && view.saving}
        error={view.kind === "error" ? view.message : view.kind === "ready" ? view.actionError : null}
        onRetry={refresh}
        onChange={handleAutoLockChange}
      />
    </div>
  {:else if section === "a2a"}
    <div class="detail-body"><A2ASection {role} /></div>
  {:else if section === "updates"}
    <div class="detail-body"><SoftwareUpdateCard {role} /></div>
  {:else if section === "audit"}
    <div class="detail-body"><AuditLogCard {role} /></div>
  {:else if section === "models"}
    <div class="detail-body">
      {#key role}<AiModelsSection {role} />{/key}
    </div>
  {:else if section === "mcp"}
    <div class="detail-body"><McpSection {role} /></div>
  {:else if section === "memory"}
    <div class="detail-body"><MemorySection {role} /></div>
  {:else if section === "system"}
    <div class="detail-body"><SystemSection {role} /></div>
  {:else if section === "about"}
    <div class="detail-body"><AboutSection {role} {deviceLabel} resolvedChrome={resolvedChrome} /></div>
  {:else}
    {#if !isOwner}
      <p class="feedback pending">
        {section === "appearance" ? "Local shell preferences save on this device. Shared appearance settings require Owner access." : "Editing quicklinks requires Owner access."}
      </p>
    {/if}
    <div class="preferences">
      {#if view.kind === "loading"}
        <p class="status-msg" role="status">Loading workspace preferences...</p>
      {:else if view.kind === "error"}
        <div class="feedback error" role="alert">
          <p>{view.message}</p>
          <button type="button" onclick={refresh}>Retry</button>
        </div>
      {:else}
        {#if view.notice}<p class="feedback ok" role="status">{view.notice}</p>{/if}
        {#if view.actionError}<p class="feedback error" role="alert">{view.actionError}</p>{/if}

        {#if section === "appearance"}
          <div class="settings-card appearance-summary">
            <div class="mode-preview">
              <h3 class="card-heading" id="settings-theme-label">Theme</h3>
              <AppleSegmented
                options={THEME_OPTIONS}
                value={themeMode}
                ariaLabel="Theme mode"
                disabled={!isOwner || view.saving}
                onChange={(next) => handleThemeChange(next as ThemeMode)}
              />
            </div>
            <div class="accent-choice">
              <h3 class="card-heading" id="settings-accent-label">Accent color</h3>
              <AppleAccentPicker
                value={activeAccent}
                disabled={!isOwner || view.saving}
                onChange={handleAccentChange}
              />
            </div>
          </div>
          <div class="settings-card">
            <h3 class="card-heading">Wallpaper &amp; Accessibility</h3>
            <div class="settings-grid">
              <div class="field">
                <label for="settings-wallpaper">Wallpaper</label>
                <select
                  id="settings-wallpaper"
                  value={activeWallpaper}
                  disabled={!isOwner || view.saving}
                  onchange={handleWallpaperChange}
                >
                  {#each WALLPAPERS as wp (wp.id)}
                    <option value={wp.id}>{wp.label}</option>
                  {/each}
                </select>
                <button type="button" class="os-choice-hit" onclick={onSettingsChoice} tabindex="-1" aria-hidden="true"></button>
              </div>
            </div>

            {#if resolvedChrome === "macos" || resolvedChrome === "windows"}
              <LiveWallpaperRows
                choice={normalizeLiveWallpaper(tweaks.liveWallpaper)}
                disabled={!isOwner || view.saving}
                onSelect={handleLiveWallpaperSelect}
              />
            {/if}

            <div class="toggle-list">
              <div class="toggle-row">
                <span>Reduce glass transparency</span>
                <AppleSwitch
                  id="settings-reduce-glass"
                  checked={reduceGlass}
                  disabled={!isOwner || view.saving}
                  ariaLabel="Reduce glass transparency"
                  onChange={(next) => handleA11yToggle("reduceGlass", next)}
                />
              </div>
              <div class="toggle-row">
                <span>High contrast borders and text</span>
                <AppleSwitch
                  id="settings-high-contrast"
                  checked={highContrast}
                  disabled={!isOwner || view.saving}
                  ariaLabel="High contrast borders and text"
                  onChange={(next) => handleA11yToggle("highContrast", next)}
                />
              </div>
              <div class="toggle-row">
                <span>Reduce motion</span>
                <AppleSwitch
                  id="settings-reduced-motion"
                  checked={reducedMotion}
                  disabled={!isOwner || view.saving}
                  ariaLabel="Reduce motion"
                  onChange={(next) => handleA11yToggle("reducedMotion", next)}
                />
              </div>
            </div>
          </div>
          <div class="settings-card">
            <h3 class="card-heading">Shell &amp; Display</h3>
            <div class="settings-grid">
              <div class="field">
                <label for="settings-desktop-shell">Desktop shell</label>
                <select id="settings-desktop-shell" value={shellPrefs.desktop} disabled={view.saving} onchange={handleDesktopShell}>
                  <option value="macos">macOS</option>
                  <option value="windows">Windows</option>
                  <option value="dashboard">Dashboard</option>
                </select>
                <button type="button" class="os-choice-hit" onclick={onSettingsChoice} tabindex="-1" aria-hidden="true"></button>
              </div>
              <div class="field">
                <label for="settings-mobile-shell">Mobile shell</label>
                <select id="settings-mobile-shell" value={shellPrefs.mobile} disabled={view.saving} onchange={handleMobileShell}>
                  <option value="ios">iOS</option>
                  <option value="android">Android</option>
                </select>
                <button type="button" class="os-choice-hit" onclick={onSettingsChoice} tabindex="-1" aria-hidden="true"></button>
              </div>
              <div class="field">
                <label for="settings-shell-override">Shell override</label>
                <select id="settings-shell-override" value={shellPrefs.override} disabled={view.saving} onchange={handleOverrideShell}>
                  <option value="auto">Auto (match screen size)</option>
                  {#each CHROME_PROFILES as p (p.id)}
                    <option value={p.id}>Pin {p.label}</option>
                  {/each}
                </select>
                <button type="button" class="os-choice-hit" onclick={onSettingsChoice} tabindex="-1" aria-hidden="true"></button>
              </div>
              <div class="field">
                <label for="settings-ios-style">iOS presentation</label>
                <select id="settings-ios-style" value={shellPrefs.iosStyle} disabled={view.saving} onchange={handleIosStyle}>
                  <option value="classic">iOS Classic</option>
                  <option value="modern">iOS Modern</option>
                </select>
                <button type="button" class="os-choice-hit" onclick={onSettingsChoice} tabindex="-1" aria-hidden="true"></button>
              </div>
            </div>
          </div>

          <div class="settings-card">
            <h3 class="card-heading">Dock &amp; Menu Bar</h3>
            <div class="settings-grid">
              <div class="field">
                <label for="settings-dock-position">Dock position</label>
                <select id="settings-dock-position" value={shellPrefs.dockPosition} disabled={view.saving} onchange={handleDockPosition}>
                  <option value="bottom">Bottom</option>
                  <option value="left">Left edge</option>
                  <option value="right">Right edge</option>
                </select>
                <button type="button" class="os-choice-hit" onclick={onSettingsChoice} tabindex="-1" aria-hidden="true"></button>
              </div>
              <div class="field">
                <label for="settings-dock-visibility">Dock visibility</label>
                <select id="settings-dock-visibility" value={shellPrefs.dockVisibility} disabled={view.saving} onchange={handleDockVisibility}>
                  <option value="always">Always visible</option>
                  <option value="auto">Auto-hide</option>
                  <option value="smart">Smart-hide (hide on window overlap)</option>
                </select>
                <button type="button" class="os-choice-hit" onclick={onSettingsChoice} tabindex="-1" aria-hidden="true"></button>
              </div>
            </div>
            <div class="toggle-list">
              <div class="toggle-row">
                <span>Group secondary dock apps into folders</span>
                <AppleSwitch
                  id="settings-dock-grouped"
                  checked={shellPrefs.dockGrouped}
                  disabled={view.saving}
                  ariaLabel="Group secondary dock apps into folders"
                  onChange={(next) => handleShellToggle("dockGrouped", next)}
                />
              </div>
              <div class="toggle-row">
                <span>Show compact host monitor (CPU, RAM, network) in menu bar</span>
                <AppleSwitch
                  id="settings-menubar-stats"
                  checked={shellPrefs.menuBarStats}
                  disabled={view.saving}
                  ariaLabel="Show compact host monitor in menu bar"
                  onChange={(next) => handleShellToggle("menuBarStats", next)}
                />
              </div>
              <div class="toggle-row">
                <span>Show AI provider quota monitor in menu bar (Owner only)</span>
                <AppleSwitch
                  id="settings-menubar-ai-usage"
                  checked={shellPrefs.menuBarAiUsage}
                  disabled={!isOwner || view.saving}
                  ariaLabel="Show AI provider quota monitor in menu bar"
                  onChange={(next) => handleShellToggle("menuBarAiUsage", next)}
                />
              </div>
            </div>
          </div>

          <div class="settings-card">
            <h3 class="card-heading">Theme Presets</h3>
            <ThemePresetGallery
              activePreset={view.prefs.tweaks?.preset ?? null}
              disabled={!isOwner || view.saving}
              onSelect={handlePresetSelect}
            />
          </div>

        {:else if section === "quicklinks"}
          <div class="settings-card">
            <h3 class="card-heading">{isMobileStack ? "Saved links" : "Quicklinks"} ({quicklinks.length})</h3>
            {#if quicklinks.length === 0}
              <p class="status-msg">No quicklinks saved yet.</p>
            {:else}
              <ul class="ql-list" aria-label="Saved quicklinks">
                {#each quicklinks as item (item.id)}
                  <li class="ql-row">
                    <a class="ql-link" href={item.url} target="_blank" rel="noopener noreferrer">
                      <strong>{item.title}</strong>
                      <span>{item.url}</span>
                    </a>
                    {#if isOwner}
                      <div class="ql-actions">
                        {#if confirmRemoveId === item.id}
                          <button type="button" class="danger" disabled={view.saving} onclick={() => confirmRemove(item.id)}>Confirm remove</button>
                          <button type="button" disabled={view.saving} onclick={() => { confirmRemoveId = null; }}>Cancel</button>
                        {:else}
                          <button type="button" disabled={view.saving} onclick={() => { confirmRemoveId = item.id; }}>Remove</button>
                        {/if}
                      </div>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
            {#if isOwner}
              <form class="ql-form" onsubmit={(e) => void handleAddQuicklink(e)} novalidate>
                <div class="field">
                  <label for="quicklink-title">Title</label>
                  <input id="quicklink-title" type="text" bind:value={newTitle} disabled={view.saving} placeholder="Docs" />
                </div>
                <div class="field">
                  <label for="quicklink-url">URL</label>
                  <input id="quicklink-url" type="url" bind:value={newUrl} disabled={view.saving} placeholder="https://example.com" required />
                </div>
                {#if formError}<p class="feedback error" role="alert">{formError}</p>{/if}
                <div class="actions">
                  <button type="submit" class="primary" disabled={view.saving}>
                    {view.saving ? "Saving..." : "Add quicklink"}
                  </button>
                </div>
              </form>
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  {/if}
{/snippet}

<section
  class="settings-root"
  bind:this={settingsRoot}
  data-settings-state={view.kind}
  data-settings-variant={navMode}
  data-settings-active={isMobileStack ? activeSection : effectiveDesktopSection}
  data-shell-family={design.family}
  aria-label="Settings"
  aria-busy={view.kind === "loading"}
>
  {#if navMode === "ios-stack"}
    <!-- Keep the same search and section list when a tablet shows the detail beside it. -->
    <div class="ios-settings-wrap" class:has-detail={activeSection !== null}>
      {#if activeSection === null || activeSection === "models"}
        <div class="ios-root-pane" in:fly={paneSlide(-24)}>
          {#if activeSection === "models"}<h2 class="settings-rail-title">Settings</h2>{/if}
          <div class="ios-search-wrap">
            {#if activeSection === "models"}
              <svg class="settings-search-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
            {/if}
            <label class="sr-only" for="ios-settings-search">Search settings</label>
            <input id="ios-settings-search" class="ios-search-input" type="search" bind:value={query} onkeydown={openSearchResult} placeholder="Search" />
          </div>
          <nav class="ios-inset-group" aria-label="Settings sections">
            {#each filteredSections as sec (sec.id)}
              {#if !query.trim() && groupTitles[sec.id]}
                <p class="settings-group-heading">{groupTitles[sec.id]}</p>
              {/if}
              <button type="button" class="ios-group-row" data-settings-section={sec.id}
                aria-current={sec.id === activeSection ? "page" : undefined} onclick={() => selectSection(sec.id)}>
                <span class="ios-row-icon" style:background={sec.tint} aria-hidden="true">
                  <svg class="ios-row-glyph" viewBox="0 0 24 24"><use href={`#${sec.icon}`} /></svg>
                </span>
                <span class="ios-row-label">{sec.label}</span>
                {#if sectionValues[sec.id]}<span class="settings-current">{sectionValues[sec.id]}</span>{/if}
                <span class="ios-row-chevron" aria-hidden="true">&#8250;</span>
              </button>
            {:else}
              <NoMatches message="No settings match your search." reset={() => { query = ""; }} />
            {/each}
          </nav>
        </div>
      {/if}
      {#if activeSection === "models"}<ModelsNavigation />{/if}
      {#key activeSection}
        {#if activeSection !== null}
          <div class="ios-detail-pane" tabindex="-1" in:fly={paneSlide(28)}>
            {#if activeSection === "models"}<h2 class="ios-detail-title">{activeMeta.label}</h2>{/if}
            {@render sectionContent(activeSection)}
          </div>
        {/if}
      {/key}
    </div>
  {:else if navMode === "android-list"}
    <!-- Android: Material You expressive list with tonal circular icons & subtitles -->
    <div class="android-settings-wrap">
      {#if activeSection === null}
        <div class="m3-search-wrap">
          <label class="sr-only" for="m3-settings-search">Search settings</label>
          <input id="m3-settings-search" class="m3-search-input" type="search" bind:value={query} onkeydown={openSearchResult} placeholder="Search settings" />
        </div>
        <nav class="m3-settings-list" aria-label="Settings sections">
          {#each filteredSections as sec (sec.id)}
            {#if !query.trim() && groupTitles[sec.id]}
              <p class="settings-group-heading">{groupTitles[sec.id]}</p>
            {/if}
            <button type="button" class="m3-list-row" data-settings-section={sec.id} onclick={() => selectSection(sec.id)}>
              <span class="m3-tonal-icon" style:--m3-tint={sec.tint} aria-hidden="true">
                <svg class="m3-tonal-glyph" viewBox="0 0 24 24"><use href={`#${sec.icon}`} /></svg>
              </span>
              <span class="m3-row-copy">
                <span class="m3-row-title">{sec.label}</span>
                <span class="m3-row-sub">{sec.subtitle}</span>
              </span>
            </button>
          {:else}
            <NoMatches message="No settings match your search." reset={() => { query = ""; }} />
          {/each}
        </nav>
      {:else}
        <div class="m3-detail-pane" tabindex="-1">
          {@render sectionContent(activeSection)}
        </div>
      {/if}
    </div>
  {:else if navMode === "windows-rail"}
    <WindowsSettings
      bind:query
      bind:navOpen={sidebarOpen}
      {role}
      {deviceLabel}
      {themeMode}
      {themeModeLabel}
      updateChannel={updateChannelLabel}
      {activeWallpaper}
      {reducedMotion}
      {reduceGlass}
      {highContrast}
      saving={view.kind !== "ready" || view.saving}
      {activeSection}
      onTheme={handleThemeChange}
      onWallpaper={setWallpaper}
      onA11y={handleA11yToggle}
      onSelectSection={selectSection}
    >
      {#snippet preferenceStatus()}
        {#if view.kind === "loading"}
          <p role="status">Loading workspace preferences…</p>
        {:else if view.kind === "error"}
          <p class="feedback error" role="alert">{view.message} <button type="button" onclick={refresh}>Retry</button></p>
        {:else if view.actionError}
          <p class="feedback error" role="alert">{view.actionError}</p>
        {/if}
      {/snippet}
      {#snippet detail(section)}
        {@render sectionContent(section)}
      {/snippet}
    </WindowsSettings>
  {:else if navMode === "macos-sidebar"}
    <!-- Desktop split view: macOS System Settings sidebar -->
    <div
      class="split-settings is-macos"
      class:nav-open={sidebarOpen}
    >
      <aside class="settings-sidebar" class:open={sidebarOpen} aria-label="Settings navigation">
        <button
          type="button"
          class="sidebar-narrow-close"
          onclick={() => toggleNavigation(false)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-left" /></svg>
          Done
        </button>
        <div class="sidebar-search">
          <label class="sr-only" for="desktop-settings-search">Search settings</label>
          <input id="desktop-settings-search" type="search" bind:value={query} onkeydown={openSearchResult} placeholder="Search" />
        </div>
        <nav class="sidebar-nav" id="settings-narrow-list" aria-label="Settings sections">
          {#each filteredSections as sec (sec.id)}
            {@const selected = effectiveDesktopSection === sec.id}
            {#if !query.trim() && groupTitles[sec.id]}
              <p class="settings-group-heading">{groupTitles[sec.id]}</p>
            {/if}
            <button
              type="button"
              class="sidebar-item"
              class:active={selected}
              aria-current={selected ? "page" : undefined}
              data-settings-section={sec.id}
              onclick={() => selectSection(sec.id)}
            >
              <span class="sidebar-glyph" style:--glyph-tint={sec.tint} aria-hidden="true">
                <svg class="sidebar-glyph-svg" viewBox="0 0 24 24"><use href={`#${sec.icon}`} /></svg>
              </span>
              <span class="sidebar-label">{sec.label}</span>
              {#if sectionValues[sec.id]}
                <span class="sidebar-value">{sectionValues[sec.id]}</span>
              {/if}
              <svg class="sidebar-chevron" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-right" /></svg>
            </button>
          {/each}
          {#if filteredSections.length === 0}
            <NoMatches message="No settings match your search." reset={() => { query = ""; }} />
          {/if}
        </nav>
      </aside>

      <div class="settings-main">
        <header class="split-header">
          <div class="split-title-group">
            <button
              type="button"
              class="narrow-nav-toggle"
              aria-expanded={sidebarOpen}
              aria-controls="settings-narrow-list"
              onclick={() => toggleNavigation(!sidebarOpen)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-left" /></svg>
              Sections
            </button>
            <h2 class="macos-section-title">{activeMeta.label}</h2>
          </div>
          {#if effectiveDesktopSection === "appearance" || effectiveDesktopSection === "quicklinks"}
            <button type="button" disabled={view.kind === "loading" || (view.kind === "ready" && view.saving)} onclick={refresh}>
              {view.kind === "loading" ? "Loading..." : "Refresh"}
            </button>
          {/if}
        </header>
        <div class="split-detail">
          {@render sectionContent(effectiveDesktopSection)}
        </div>
      </div>
    </div>
  {:else}
    <!-- Dashboard: dense operational cockpit tab strip -->
    <div class="dash-settings">
      <nav class="dash-tabs" aria-label="Settings sections">
        {#each SETTINGS_SECTIONS as sec (sec.id)}
          <button
            type="button"
            class="dash-tab"
            aria-current={effectiveDesktopSection === sec.id ? "page" : undefined}
            class:active={effectiveDesktopSection === sec.id}
            data-settings-section={sec.id}
            onclick={() => selectSection(sec.id)}
          >
            {sec.label}
          </button>
        {/each}
      </nav>
      <header class="feature-header dash-settings-head">
        <h2>{activeMeta.label}</h2>
        {#if effectiveDesktopSection === "appearance" || effectiveDesktopSection === "quicklinks"}
          <button type="button" disabled={view.kind === "loading" || (view.kind === "ready" && view.saving)} onclick={refresh}>
            {view.kind === "loading" ? "Loading..." : "Refresh"}
          </button>
        {/if}
      </header>
      <div class="dash-detail">
        {@render sectionContent(effectiveDesktopSection)}
      </div>
    </div>
  {/if}
</section>
