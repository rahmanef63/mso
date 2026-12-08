// Shared configuration for the Apple shell acceptance harness.
//
// Kept in one place so a suite module and the self-test cannot disagree about which
// viewports, themes and selectors the run covers.

export const VIEWPORTS = [
  { name: "320x568", width: 320, height: 568, phone: true },
  { name: "390x844", width: 390, height: 844, phone: true },
  { name: "1024x768", width: 1024, height: 768, phone: false },
  { name: "1440x900", width: 1440, height: 900, phone: false },
];

export const THEMES = ["dark", "light"];

// iPad split is the iOS shell at tablet width, not the removed floating device switcher.
export const IPAD_VIEWPORTS = [
  { name: "1024x768", width: 1024, height: 768 },
  { name: "768x1024", width: 768, height: 1024 },
];

export const PRINCIPAL_TARGETS = [
  ".app-dock .dock-item",
  ".app-dock .macos-dock-btn",
  ".ios-dock-item",
  ".entry-row",
  ".ios-group-row",
  ".m3-list-row",
  ".sidebar-item",
  ".ios-glass-pill",
];

export const TOP_BARS = [".macos-menubar", ".mobile-app-bar", ".taskbar", ".dash-header"];
export const BOTTOM_BARS = [".app-dock", ".dock-shell", ".ios-dock-wrap", ".ios-home-indicator", ".taskbar"];
