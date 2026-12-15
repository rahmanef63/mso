import { filterSections, type SettingsSectionId } from "./settings-sections.ts";

export type WinPageId =
  | "home"
  | "system"
  | "devices"
  | "network"
  | "personalization"
  | "apps"
  | "account"
  | "time"
  | "accessibility"
  | "privacy"
  | "update";

export type WinRow = {
  id: string;
  title: string;
  subtitle: string;
  icon: string;
  tint: string;
  section?: SettingsSectionId;
  page?: WinPageId;
};

export type WinPage = {
  id: WinPageId;
  label: string;
  icon: string;
  tint: string;
  rows: readonly WinRow[];
};

export const WIN_PAGES: readonly WinPage[] = [
  {
    id: "home",
    label: "Home",
    icon: "home",
    tint: "#60a5fa",
    rows: [
      { id: "home-personal", title: "Personalization", subtitle: "Theme, wallpaper, and shell", icon: "g-moon", tint: "#a78bfa", page: "personalization" },
      { id: "home-system", title: "System", subtitle: "Storage, cleanup, and host details", icon: "g-disk", tint: "#38bdf8", page: "system" },
      { id: "home-account", title: "Account", subtitle: "Role, avatar, and auto-lock", icon: "g-people", tint: "#c084fc", page: "account" },
      { id: "home-update", title: "Software update", subtitle: "Version and release channel", icon: "g-download", tint: "#34d399", page: "update" },
      { id: "home-a11y", title: "Accessibility", subtitle: "Contrast, glass, and motion", icon: "g-accessibility", tint: "#38bdf8", page: "accessibility" },
    ],
  },
  {
    id: "system",
    label: "System",
    icon: "g-gear",
    tint: "#38bdf8",
    rows: [
      { id: "sys-storage", title: "Storage", subtitle: "Cleanup categories and federation workers", icon: "g-disk", tint: "#38bdf8", section: "system" },
      { id: "sys-update", title: "Software update", subtitle: "Running build and release channel", icon: "g-download", tint: "#34d399", page: "update" },
      { id: "sys-about", title: "About", subtitle: "Version, changelog, and build", icon: "g-info", tint: "#94a3b8", section: "about" },
    ],
  },
  {
    id: "devices",
    label: "Devices",
    icon: "g-bluetooth",
    tint: "#60a5fa",
    rows: [
      { id: "dev-account", title: "Account and pairing", subtitle: "This browser, avatar, and auto-lock", icon: "g-people", tint: "#60a5fa", section: "account" },
    ],
  },
  {
    id: "network",
    label: "Network",
    icon: "g-wifi",
    tint: "#38bdf8",
    rows: [
      { id: "net-mcp", title: "MCP servers", subtitle: "Toolsets, scopes, and server status", icon: "g-globe", tint: "#2dd4bf", section: "mcp" },
      { id: "net-a2a", title: "Agent-to-agent", subtitle: "Peer agents, credentials, and activity", icon: "g-share", tint: "#fb923c", section: "a2a" },
    ],
  },
  {
    id: "personalization",
    label: "Personalization",
    icon: "g-moon",
    tint: "#a78bfa",
    rows: [
      { id: "pers-shell", title: "Background, colors, and shell", subtitle: "Wallpaper, dock, and theme preset", icon: "g-sliders", tint: "#a78bfa", section: "appearance" },
    ],
  },
  {
    id: "apps",
    label: "Apps",
    icon: "g-grid",
    tint: "#60a5fa",
    rows: [
      { id: "apps-models", title: "AI models", subtitle: "Providers, keys, and connection tests", icon: "g-sliders", tint: "#f472b6", section: "models" },
      { id: "apps-links", title: "Quicklinks", subtitle: "Saved bookmarks and shortcuts", icon: "g-share", tint: "#22d3ee", section: "quicklinks" },
    ],
  },
  {
    id: "account",
    label: "Account",
    icon: "g-people",
    tint: "#c084fc",
    rows: [],
  },
  {
    id: "time",
    label: "Time & language",
    icon: "g-clock",
    tint: "#38bdf8",
    rows: [],
  },
  {
    id: "accessibility",
    label: "Accessibility",
    icon: "g-accessibility",
    tint: "#38bdf8",
    rows: [],
  },
  {
    id: "privacy",
    label: "Privacy & security",
    icon: "g-lock",
    tint: "#fbbf24",
    rows: [
      { id: "priv-audit", title: "Audit log", subtitle: "Recent host actions", icon: "g-lock", tint: "#fbbf24", section: "audit" },
      { id: "priv-memory", title: "Memory", subtitle: "Agent memory stores and retention", icon: "g-clock", tint: "#c084fc", section: "memory" },
      { id: "priv-lock", title: "Sign-in and auto-lock", subtitle: "Role and lock timer", icon: "g-people", tint: "#60a5fa", section: "account" },
    ],
  },
  {
    id: "update",
    label: "Software update",
    icon: "g-download",
    tint: "#34d399",
    rows: [],
  },
];

export function winPageById(id: WinPageId): WinPage {
  return WIN_PAGES.find((page) => page.id === id) ?? WIN_PAGES[0];
}

export function filterWinRows(query: string): WinRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: WinRow[] = [];
  const matchingSections = new Set(filterSections(query).map(section => section.id));
  for (const page of WIN_PAGES) {
    if (page.label.toLowerCase().includes(q)) {
      hits.push({
        id: `page-${page.id}`,
        title: page.label,
        subtitle: "Settings page",
        icon: page.icon,
        tint: page.tint,
        page: page.id,
      });
    }
    for (const row of page.rows) {
      if ((row.section && matchingSections.has(row.section)) || `${row.title} ${row.subtitle}`.toLowerCase().includes(q)) {
        hits.push(row.section ? { ...row, page: page.id } : row);
      }
    }
  }
  const seen = new Set<string>();
  return hits.sort((a, b) => Number(!!b.section) - Number(!!a.section)).filter(row => {
    const target = row.section ? `section:${row.section}` : `page:${row.page}`;
    if (seen.has(target)) return false;
    seen.add(target);
    return true;
  });
}
