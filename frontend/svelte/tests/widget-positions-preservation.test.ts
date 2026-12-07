import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WIDGET_STATE,
  WIDGET_STORAGE_KEY,
  readWidgetState,
  toggleWidget,
  writeWidgetState,
  type WidgetState,
} from "../src/lib/shell/widget-registry.ts";
import type { StorageLike } from "../src/lib/shell/shell-prefs-store.ts";

// The shared registry key also holds v1's free-drag arrangement. v2 never renders
// or edits it, but it must not erase it: otherwise the first toggle in v2 destroys
// an arrangement the user can still get back with a v1 build. These tests pin the
// preservation, the v1 reader recovering it, the invalid shapes that are dropped,
// and that a browser with no positions writes the exact same bytes as before.

const V1_BLOB = {
  on: true,
  enabled: ["clock", "cpu", "mem"],
  sizes: { cpu: "l", clock: "s" },
  positions: {
    clock: { x: 40, y: 60 },
    cpu: { x: 320, y: 24 },
    mem: { x: 0, y: 10 },
  },
};

/** v1's own `cleanPositions`, quoted from
 *  frontend/slices/appshell/features/widgets/widget-registry.ts at 0c324015^ so the
 *  test proves recovery with the old reader instead of with the new writer. */
function v1CleanPositions(raw: unknown): Record<string, { x: number; y: number }> {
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

const stored = (storage: { dump: () => Record<string, string> }) =>
  JSON.parse(storage.dump()[WIDGET_STORAGE_KEY]!) as Record<string, unknown>;

test("a v2 toggle keeps the v1 positions and the old reader still recovers them", () => {
  const storage = storageOf({ [WIDGET_STORAGE_KEY]: JSON.stringify(V1_BLOB) });
  const before = readWidgetState(storage);
  const after = toggleWidget(before, "net");

  assert.equal(writeWidgetState(after, storage), true);
  const raw = stored(storage);

  // New state wins for the fields v2 owns.
  assert.equal(raw.on, true);
  assert.deepEqual(raw.enabled, ["clock", "cpu", "mem", "net"]);
  assert.deepEqual(raw.sizes, V1_BLOB.sizes);
  // The arrangement is still there, and v1's reader returns the same coordinates.
  assert.deepEqual(v1CleanPositions(raw.positions), V1_BLOB.positions);
});

test("only coordinates a v1 build could have written are preserved", () => {
  const storage = storageOf({
    [WIDGET_STORAGE_KEY]: JSON.stringify({
      ...V1_BLOB,
      positions: {
        clock: { x: 40, y: 60 },
        cpu: { x: Number.NaN, y: 24 },
        mem: { x: -5, y: 10 },
        net: { x: "320", y: 24 },
        "not-a-widget": { x: 1, y: 2 },
        disk: null,
        uptime: { x: Number.POSITIVE_INFINITY, y: 1 },
      },
    }),
  });
  const state = readWidgetState(storage);
  assert.equal(writeWidgetState(state, storage), true);

  const raw = stored(storage);
  assert.deepEqual(raw.positions, { clock: { x: 40, y: 60 } });
  // The fields v2 owns are untouched by the bad entries.
  assert.equal(raw.on, true);
  assert.deepEqual(raw.enabled, V1_BLOB.enabled);
});

test("a blob whose positions are unusable leaves no positions key behind", () => {
  for (const positions of [["nope"], "nope", 42, { clock: { x: Number.NaN, y: 1 } }, null]) {
    const storage = storageOf({ [WIDGET_STORAGE_KEY]: JSON.stringify({ ...V1_BLOB, positions }) });
    const state = readWidgetState(storage);
    assert.equal(writeWidgetState(state, storage), true);
    assert.equal("positions" in stored(storage), false, JSON.stringify(positions));
  }
});

test("a browser with no positions writes the same bytes as before", () => {
  const storage = storageOf({ [WIDGET_STORAGE_KEY]: JSON.stringify({ on: true, enabled: ["cpu"], sizes: { cpu: "l" } }) });
  const state: WidgetState = { on: false, enabled: ["mem"], sizes: { mem: "s" } };
  assert.equal(writeWidgetState(state, storage), true);
  assert.equal(storage.dump()[WIDGET_STORAGE_KEY], JSON.stringify(state));
  assert.equal("positions" in stored(storage), false);

  // Fresh storage behaves the same way.
  const empty = storageOf({});
  assert.equal(writeWidgetState(DEFAULT_WIDGET_STATE, empty), true);
  assert.equal(empty.dump()[WIDGET_STORAGE_KEY], JSON.stringify(DEFAULT_WIDGET_STATE));
});

test("a corrupt blob is still replaced wholesale, and the reader still ignores positions", () => {
  const storage = storageOf({ [WIDGET_STORAGE_KEY]: "{not json" });
  assert.equal(writeWidgetState(DEFAULT_WIDGET_STATE, storage), true);
  assert.deepEqual(stored(storage), JSON.parse(JSON.stringify(DEFAULT_WIDGET_STATE)));

  const withPositions = storageOf({ [WIDGET_STORAGE_KEY]: JSON.stringify(V1_BLOB) });
  assert.equal("positions" in readWidgetState(withPositions), false, "v2 still renders no coordinates");
});
