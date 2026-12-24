export type ChromeProfile = "macos" | "windows" | "dashboard" | "ios" | "android";
export type ChromeChoice = "auto" | ChromeProfile;

export type ChromeProfileMeta = {
  readonly id: ChromeProfile;
  readonly label: string;
  readonly description: string;
  readonly formFactor: "desktop" | "mobile";
};

export const MOBILE_VIEWPORT_MAX_PX = 640;

/** Shorter side of the largest phone screens. Tablets and unfolded foldables are above it. */
export const PHONE_SCREEN_SHORT_SIDE_MAX_PX = 500;

export type ScreenTraits = { coarsePointer: boolean; screenWidth: number; screenHeight: number };

/**
 * A phone stays a phone when it is rotated. The screen is measured instead of the viewport
 * because the software keyboard and split view shrink the viewport of a tablet too.
 */
export function isPhoneScreen({ coarsePointer, screenWidth, screenHeight }: ScreenTraits): boolean {
  const shortSide = Math.min(screenWidth, screenHeight);
  return coarsePointer && shortSide > 0 && shortSide <= PHONE_SCREEN_SHORT_SIDE_MAX_PX;
}

export function readPhoneScreen(): boolean {
  if (typeof window === "undefined") return false;
  return isPhoneScreen({
    coarsePointer: window.matchMedia("(pointer: coarse)").matches,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
  });
}

/** Width that picks the shell surface: a phone never exceeds the mobile boundary. */
export function shellSurfaceWidth(viewportWidth: number, phoneScreen: boolean): number {
  return phoneScreen ? Math.min(viewportWidth, MOBILE_VIEWPORT_MAX_PX) : viewportWidth;
}

export const CHROME_PROFILES: readonly ChromeProfileMeta[] = [
  {
    id: "macos",
    label: "macOS",
    description: "Desktop bar and dock layout with traffic-light window controls.",
    formFactor: "desktop",
  },
  {
    id: "windows",
    label: "Windows",
    description: "Desktop taskbar layout with right-aligned window controls.",
    formFactor: "desktop",
  },
  {
    id: "dashboard",
    label: "Dashboard",
    description: "Tiled workspace layout with persistent navigation header.",
    formFactor: "desktop",
  },
  {
    id: "ios",
    label: "iOS",
    description: "Compact mobile sheet layout tuned for iOS viewports.",
    formFactor: "mobile",
  },
  {
    id: "android",
    label: "Android",
    description: "Compact mobile navigation layout tuned for Android viewports.",
    formFactor: "mobile",
  },
];

const PROFILE_IDS = new Set<string>(CHROME_PROFILES.map((entry) => entry.id));

export function isChromeProfile(value: unknown): value is ChromeProfile {
  return typeof value === "string" && PROFILE_IDS.has(value);
}

export function isChromeChoice(value: unknown): value is ChromeChoice {
  return value === "auto" || isChromeProfile(value);
}

export function resolveChromeProfile(
  choice: ChromeChoice,
  viewportWidth: number,
  userAgent = "",
): ChromeProfile {
  if (choice !== "auto") {
    return choice;
  }
  if (!Number.isFinite(viewportWidth) || viewportWidth > MOBILE_VIEWPORT_MAX_PX) {
    return "macos";
  }
  if (/android/i.test(userAgent)) {
    return "android";
  }
  if (/iphone|ipad|ipod|ios/i.test(userAgent)) {
    return "ios";
  }
  return "ios";
}
