// xterm palette for both shipped themes. Colours are literal hex because the
// canvas renderer cannot resolve CSS custom properties; every foreground pair
// is checked against its own background in tests/terminal-xterm.test.ts.
export type ThemeMode = "light" | "dark";

export type TerminalTheme = {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
};

export const LIGHT_THEME: TerminalTheme = {
  background: "#ffffff",
  foreground: "#1c1c1e",
  cursor: "#1f6df0",
  cursorAccent: "#ffffff",
  selectionBackground: "#cfe0ff",
  black: "#24242b",
  red: "#a01d2b",
  green: "#14653a",
  yellow: "#7a5200",
  blue: "#1f4fa8",
  magenta: "#8b1f87",
  cyan: "#0b5f6b",
  white: "#4a4a55",
  brightBlack: "#52525b",
  brightRed: "#c62828",
  brightGreen: "#166534",
  brightYellow: "#92400e",
  brightBlue: "#1d4ed8",
  brightMagenta: "#a21caf",
  brightCyan: "#0e7490",
  brightWhite: "#1c1c1f",
};

export const DARK_THEME: TerminalTheme = {
  background: "#111214",
  foreground: "#e4e4ea",
  cursor: "#7dd3e0",
  cursorAccent: "#111214",
  selectionBackground: "#2e3340",
  black: "#8f8f9c",
  red: "#f87171",
  green: "#86efac",
  yellow: "#fcd34d",
  blue: "#93b4ff",
  magenta: "#f0a6f2",
  cyan: "#7dd3e0",
  white: "#e4e4ea",
  brightBlack: "#9c9caa",
  brightRed: "#fca5a5",
  brightGreen: "#bbf7d0",
  brightYellow: "#fde68a",
  brightBlue: "#bcd0ff",
  brightMagenta: "#f5c6f7",
  brightCyan: "#a5e8f2",
  brightWhite: "#ffffff",
};

export function themeFor(mode: ThemeMode): TerminalTheme {
  return mode === "dark" ? DARK_THEME : LIGHT_THEME;
}

/** Explicit `[data-theme]` wins; otherwise follow the OS preference. */
export function resolveThemeMode(explicit: string | undefined | null, prefersDark: boolean): ThemeMode {
  if (explicit === "dark" || explicit === "light") return explicit;
  return prefersDark ? "dark" : "light";
}

/** ANSI slots that carry text, for the contrast gate in the test suite. */
export function ansiSlots(theme: TerminalTheme): Array<{ name: string; color: string }> {
  return [
    { name: "black", color: theme.black },
    { name: "red", color: theme.red },
    { name: "green", color: theme.green },
    { name: "yellow", color: theme.yellow },
    { name: "blue", color: theme.blue },
    { name: "magenta", color: theme.magenta },
    { name: "cyan", color: theme.cyan },
    { name: "white", color: theme.white },
    { name: "brightBlack", color: theme.brightBlack },
    { name: "brightRed", color: theme.brightRed },
    { name: "brightGreen", color: theme.brightGreen },
    { name: "brightYellow", color: theme.brightYellow },
    { name: "brightBlue", color: theme.brightBlue },
    { name: "brightMagenta", color: theme.brightMagenta },
    { name: "brightCyan", color: theme.brightCyan },
    { name: "brightWhite", color: theme.brightWhite },
  ];
}

/** WCAG 2.1 relative luminance of a `#rrggbb` colour. */
export function relativeLuminance(hex: string): number {
  const body = hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(body)) throw new Error(`Unsupported colour: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(body.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
