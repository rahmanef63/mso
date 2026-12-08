import { mount } from "svelte";
import App from "./App.svelte";

// Settings -> Browser backup reads and writes `localStorage` through
// getShellStorage(). The harness replaces that global with a Map before the card
// mounts, so the real browser profile is never read and nothing this run stages
// can survive it. The override is verified, not assumed: if the property cannot
// be redefined the page reports it and the test fails instead of drifting onto
// real storage.
const SEED: Record<string, string> = {
  "mso.shell.accent": "#111111",
  "mso.shell.boldText": "false",
  "mso.shell.textSize": "50",
};

type Harness = {
  storageOverridden: boolean;
  navMark: number;
  reads: string[];
  writes: { key: string; value: string }[];
  removals: string[];
  snapshot: () => Record<string, string>;
};

function installStorage(): Harness {
  const map = new Map<string, string>(Object.entries(SEED));
  const reads: string[] = [];
  const writes: { key: string; value: string }[] = [];
  const removals: string[] = [];
  const storage = {
    get length() { return map.size; },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem(key: string) {
      reads.push(key);
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) { writes.push({ key, value: String(value) }); map.set(key, String(value)); },
    removeItem(key: string) { removals.push(key); map.delete(key); },
    clear() { removals.push("*"); map.clear(); },
  };
  const harness: Harness = {
    storageOverridden: false,
    // Any reload replaces this value, which is how "nothing reloaded" is proved.
    navMark: Math.random(),
    reads,
    writes,
    removals,
    snapshot: () => Object.fromEntries(map),
  };
  try {
    Object.defineProperty(window, "localStorage", { configurable: true, get: () => storage });
    harness.storageOverridden = window.localStorage !== undefined && window.localStorage.getItem("mso.shell.accent") === "#111111";
  } catch {
    harness.storageOverridden = false;
  }
  (window as unknown as { __msoBackupHarness: Harness }).__msoBackupHarness = harness;
  return harness;
}

installStorage();

const target = document.getElementById("app");
if (!target) throw new Error("fixture target missing");
mount(App, { target });
