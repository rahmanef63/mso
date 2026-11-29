// Auto-lock idle timeout. Stored as `tweaks.autoLockMinutes` in the shared
// /api/prefs store so the choice follows the owner across devices. 0 means the
// idle timer is off. The route merges `tweaks` as a free-form section, so this
// key needs no backend schema change.

export const AUTO_LOCK_CHOICES = [0, 1, 5, 15, 30, 60] as const;
export type AutoLockMinutes = (typeof AUTO_LOCK_CHOICES)[number];

const CHOICE_SET = new Set<number>(AUTO_LOCK_CHOICES);

export function isAutoLockMinutes(value: unknown): value is AutoLockMinutes {
  return typeof value === "number" && CHOICE_SET.has(value);
}

/** Stored value to effective value. Tolerates a hand-edited prefs file. */
export function parseAutoLockMinutes(value: unknown): AutoLockMinutes {
  return isAutoLockMinutes(value) ? value : 0;
}

export function autoLockLabel(minutes: AutoLockMinutes): string {
  return minutes === 0 ? "Off" : `After ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export function autoLockPatch(minutes: AutoLockMinutes): { autoLockMinutes: AutoLockMinutes } {
  return { autoLockMinutes: minutes };
}
