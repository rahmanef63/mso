import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WIDGET_STATE,
  WIDGET_STORAGE_KEY,
  readWidgetState,
  setWidgetSize,
  setWidgetsOn,
  toggleWidget,
  writeWidgetState,
  type WidgetState,
} from "../src/lib/shell/widget-registry.ts";
import type { StorageLike } from "../src/lib/shell/shell-prefs-store.ts";

// Independent check of the 77bea895 preservation: a v1 arrangement has to survive
// MORE than the first save. Every save re-reads whatever the last one wrote, so a
// second write is where a "preserve only what I parsed" mistake shows up.
// Synthetic storage; nothing is rendered and no drag is simulated.

const V1_LAYOUT = {
  on: true,
  enabled: ["clock", "cpu", "mem"],
  sizes: { cpu: "l", clock: "s" },
  positions: {
    clock: { x: 40, y: 60 },
    cpu: { x: 320, y: 24 },
    mem: { x: 0, y: 10 },
  },
};

/** v1's cleanPositions, quoted from 0c324015^, so recovery is proven by the old
 *  reader rather than by the new writer. */
function v1Positions(raw: unknown): Record<string, { x: number; y: number }> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, { x: number; y: number }> = {};
  for (const [id, v] of Object.entries(raw as Record<string, { x?: unknown; y?: unknown }>)) {
    if (v && typeof v.x === "number" && typeof v.y === "number") out[id] = { x: v.x, y: v.y };
  }
  return out;
}

function storageOf(entries: Record<string, string>): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map<string, string>(Object.entries(entries));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    dump: () => Object.fromEntries(data),
  };
}

const positionsIn = (storage: { dump: () => Record<string, string> }) =>
  v1Positions(JSON.parse(storage.dump()[WIDGET_STORAGE_KEY]!).positions);

test("the v1 arrangement survives two repeated saves with other fields changing", () => {
  const storage = storageOf({ [WIDGET_STORAGE_KEY]: JSON.stringify(V1_LAYOUT) });

  // Save 1: toggle a widget, as the picker does.
  const first = toggleWidget(readWidgetState(storage), "net");
  assert.equal(writeWidgetState(first, storage), true);
  assert.deepEqual(positionsIn(storage), V1_LAYOUT.positions);

  // Save 2: a different surface changes size and then the master switch. Each one
  // is a fresh read-modify-write of what save 1 left behind.
  const resized = setWidgetSize(readWidgetState(storage), "mem", "l");
  assert.equal(writeWidgetState(resized, storage), true);
  const hidden = setWidgetsOn(readWidgetState(storage), false);
  assert.equal(writeWidgetState(hidden, storage), true);

  assert.deepEqual(positionsIn(storage), V1_LAYOUT.positions, "coordinates must survive every save");
  const raw = JSON.parse(storage.dump()[WIDGET_STORAGE_KEY]!) as Record<string, unknown>;
  assert.equal(raw.on, false);
  assert.deepEqual(raw.enabled, ["clock", "cpu", "mem", "net"]);
  assert.deepEqual(raw.sizes, { cpu: "l", clock: "s", mem: "l" });
  // v2 still renders no coordinates: the writer preserves them, the reader ignores them.
  assert.equal("positions" in readWidgetState(storage), false);
});

test("a save on a browser without an arrangement keeps the payload minimal", () => {
  const storage = storageOf({ [WIDGET_STORAGE_KEY]: JSON.stringify({ on: true, enabled: ["cpu"], sizes: {} }) });
  const next: WidgetState = { ...DEFAULT_WIDGET_STATE, enabled: ["cpu"] };
  assert.equal(writeWidgetState(next, storage), true);
  assert.equal(storage.dump()[WIDGET_STORAGE_KEY], JSON.stringify(next));
});
