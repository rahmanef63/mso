// Settings section registry. Kept in TypeScript (not inside SettingsApp.svelte)
// so section order, labels, and the mobile search index can be unit tested
// without instantiating a Svelte component.

export type SettingsSectionId =
  | "appearance" | "models" | "mcp" | "a2a" | "memory" | "system"
  | "quicklinks" | "account" | "updates" | "audit" | "about";

export type SectionMeta = {
  id: SettingsSectionId;
  label: string;
  subtitle: string;
  icon: string;
  tint: string;
};

export const SETTINGS_SECTIONS: readonly SectionMeta[] = [
  { id: "appearance", label: "Appearance & Shell", subtitle: "OS shell, theme, wallpaper, accessibility", icon: "g-moon", tint: "#2563eb" },
  { id: "quicklinks", label: "Quicklinks", subtitle: "Saved bookmarks and workspace shortcuts", icon: "g-share", tint: "#0e7490" },
  { id: "models", label: "AI Models", subtitle: "Choose providers, test connections, and show models in Alfa", icon: "g-sliders", tint: "#db2777" },
  { id: "mcp", label: "MCP Servers", subtitle: "Model Context Protocol servers, toolsets, and scopes", icon: "g-globe", tint: "#0f766e" },
  { id: "a2a", label: "Agent-to-Agent", subtitle: "Inbound server, peer agents, credentials, and activity", icon: "g-people", tint: "#c2410c" },
  { id: "memory", label: "Memory", subtitle: "Agent memory stores, retention, and retrieval", icon: "g-clock", tint: "#9333ea" },
  { id: "system", label: "System & Storage", subtitle: "Cleanup, federation workers, update automation", icon: "g-disk", tint: "#b45309" },
  { id: "account", label: "Account & Device", subtitle: "Role, avatar, auto-lock, and pairing status", icon: "g-people", tint: "#7c3aed" },
  { id: "updates", label: "Software Update", subtitle: "Version status and release channel", icon: "g-download", tint: "#047857" },
  { id: "audit", label: "Audit Log", subtitle: "Recent host actions and security events", icon: "g-lock", tint: "#a16207" },
  { id: "about", label: "About", subtitle: "Version, changelog, and build provenance", icon: "g-info", tint: "#475569" },
];

const controlNames: Partial<Record<SettingsSectionId, string>> = {
  appearance: "dock position visibility menu bar monitor quota desktop mobile dark light accent color theme presets reduce motion glass transparency high contrast",
  account: "sign in auto lock timer paired devices",
  models: "API key connection test",
  system: "disk space backup restore",
  mcp: "project MCP",
  a2a: "A2A",
};

export function filterSections(query: string): readonly SectionMeta[] {
  const q = query.trim().toLowerCase();
  if (!q) return SETTINGS_SECTIONS;
  return SETTINGS_SECTIONS.filter(
    (s) => `${s.label} ${s.subtitle} ${controlNames[s.id] ?? ""}`.toLowerCase().includes(q),
  );
}

export function sectionById(id: SettingsSectionId | null | undefined): SectionMeta {
  return SETTINGS_SECTIONS.find((s) => s.id === id) ?? SETTINGS_SECTIONS[0];
}
