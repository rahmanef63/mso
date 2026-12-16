import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ENABLED, DEFAULT_WIDGET_STATE, WIDGET_META, WIDGET_STORAGE_KEY,
  moveWidget, normalizeWidgetState, readWidgetState, setWidgetSize, setWidgetsOn, sizeOf,
  toggleWidget, toggleWidgetFromPicker, writeWidgetState, type WidgetId, type WidgetState,
} from "../src/lib/shell/widget-registry.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

test("the registry keeps v1's 16 widget types and their ids", () => {
  // These ids are the persisted contract. Renaming one silently orphans a saved layout,
  // so the exact set is asserted rather than a count.
  assert.deepEqual(WIDGET_META.map((w) => w.id), [
    "cpu", "mem", "disk", "net", "uptime",
    "clock", "calendar", "timer", "tasks", "notes", "markdown", "html",
    "embed", "quicklinks", "theme", "shell",
  ]);
  // The five data-backed widgets are the ones fed by /api/v1/sys/stats.
  assert.deepEqual(WIDGET_META.filter((w) => w.data).map((w) => w.id), ["cpu", "mem", "disk", "net", "uptime"]);
});

test("the storage key is v1's, so an existing layout survives the cutover", () => {
  assert.equal(WIDGET_STORAGE_KEY, "mso:desktop-widgets");
});

test("a v1 layout is adopted as-is, including sizes", () => {
  const storage = memoryStorage({
    [WIDGET_STORAGE_KEY]: JSON.stringify({
      on: true,
      enabled: ["cpu", "clock", "net"],
      sizes: { cpu: "l", clock: "s" },
    }),
  });
  const state = readWidgetState(storage);
  assert.deepEqual(state.enabled, ["cpu", "clock", "net"]);
  assert.equal(sizeOf(state, "cpu"), "l");
  assert.equal(sizeOf(state, "clock"), "s");
  // No recorded size means the medium default, not undefined.
  assert.equal(sizeOf(state, "net"), "m");
});

test("the pre-registry on/off flag is understood", () => {
  // Before the registry, v1 stored just the string "1"/"0".
  assert.equal(normalizeWidgetState({ on: "0" }).on, false);
  assert.equal(normalizeWidgetState({ on: "1" }).on, true);
  // That blob has no `enabled`, so the default desktop is restored with it.
  assert.deepEqual(normalizeWidgetState({ on: "0" }).enabled, [...DEFAULT_ENABLED]);
});

test("unknown ids and bad sizes are dropped, never carried into a slot", () => {
  // A widget id with no renderer would take a slot the user cannot remove.
  const state = normalizeWidgetState({
    on: true,
    enabled: ["cpu", "not-a-widget", "mem", "cpu"],
    sizes: { cpu: "xl", mem: "s", bogus: "m" },
  });
  assert.deepEqual(state.enabled, ["cpu", "mem"], "unknown dropped and duplicates collapsed");
  assert.deepEqual(state.sizes, { mem: "s" }, "invalid size and unknown key dropped");
});

test("an intentionally empty desktop stays empty", () => {
  // Hiding every widget is a preference. Only a blob with no `enabled` field at all
  // restores the defaults, otherwise turning everything off would undo itself on reload.
  assert.deepEqual(normalizeWidgetState({ on: true, enabled: [] }).enabled, []);
});

test("toggle, size and on/off are pure and reversible", () => {
  const base = { ...DEFAULT_WIDGET_STATE };
  const added = toggleWidget(base, "clock");
  assert.deepEqual(added.enabled, ["cpu", "mem", "disk", "clock"]);
  assert.deepEqual(toggleWidget(added, "clock").enabled, base.enabled, "toggle is its own inverse");

  const sized = setWidgetSize(base, "cpu", "l");
  assert.equal(sizeOf(sized, "cpu"), "l");
  assert.equal(sizeOf(base, "cpu"), "m", "the original state is not mutated");

  assert.equal(setWidgetsOn(base, false).on, false);
  assert.equal(base.on, true);
});

const reorderBase: WidgetState = {
  on: true,
  enabled: ["cpu", "mem", "disk", "net"],
  sizes: { cpu: "l", net: "s" },
};

test("moveWidget moves a widget to the first and last slot", () => {
  assert.deepEqual(moveWidget(reorderBase, "cpu", 3).enabled, ["mem", "disk", "net", "cpu"]);
  assert.deepEqual(moveWidget(reorderBase, "net", 0).enabled, ["net", "cpu", "mem", "disk"]);
});

test("moveWidget moves a middle widget by the requested number of slots", () => {
  // Target indices are positions in the original array, which is what a hovered card gives.
  assert.deepEqual(moveWidget(reorderBase, "mem", 2).enabled, ["cpu", "disk", "mem", "net"]);
  assert.deepEqual(moveWidget(reorderBase, "disk", 1).enabled, ["cpu", "disk", "mem", "net"]);
});

test("moveWidget clamps targets outside the enabled range", () => {
  assert.deepEqual(moveWidget(reorderBase, "cpu", 99).enabled, ["mem", "disk", "net", "cpu"]);
  assert.deepEqual(moveWidget(reorderBase, "net", -99).enabled, ["net", "cpu", "mem", "disk"]);
  assert.deepEqual(moveWidget(reorderBase, "mem", -1).enabled, ["mem", "cpu", "disk", "net"]);
  assert.deepEqual(moveWidget(reorderBase, "net", 99).enabled, ["cpu", "mem", "disk", "net"]);
});

test("moveWidget returns the same state for an unknown id or a no-op move", () => {
  assert.equal(moveWidget(reorderBase, "not-a-widget" as unknown as WidgetId, 1), reorderBase);
  assert.equal(moveWidget(reorderBase, "mem", 1), reorderBase, "same index is a no-op");
  assert.equal(moveWidget(reorderBase, "cpu", -4), reorderBase, "a clamp to the same slot is a no-op");
});

test("moveWidget never mutates the input state or its nested values", () => {
  const snapshot = structuredClone(reorderBase);
  const moved = moveWidget(reorderBase, "mem", 3);
  assert.deepEqual(reorderBase, snapshot);
  assert.notEqual(moved, reorderBase, "an actual move returns a new state object");
  assert.deepEqual(moved.sizes, reorderBase.sizes, "size preferences survive a reorder");
  assert.equal(moved.on, reorderBase.on);
});

test("a reordered layout round-trips through storage in the new order", () => {
  const storage = memoryStorage();
  const moved = moveWidget(DEFAULT_WIDGET_STATE, "cpu", 2);
  assert.deepEqual(moved.enabled, ["mem", "disk", "cpu"]);
  assert.equal(writeWidgetState(moved, storage), true);
  assert.deepEqual(readWidgetState(storage).enabled, ["mem", "disk", "cpu"]);
});

test("corrupt JSON and blocked storage fall back to the default desktop", () => {
  assert.deepEqual(readWidgetState(memoryStorage({ [WIDGET_STORAGE_KEY]: "{not json" })), { ...DEFAULT_WIDGET_STATE });
  assert.deepEqual(readWidgetState(null), { ...DEFAULT_WIDGET_STATE });

  const failing = {
    getItem: () => null,
    setItem: () => { throw new Error("QuotaExceededError"); },
    removeItem: () => {},
  };
  assert.equal(writeWidgetState(DEFAULT_WIDGET_STATE, failing), false, "a failed write reports false");
  assert.equal(writeWidgetState(DEFAULT_WIDGET_STATE, null), false);
});

test("a written state round-trips, so a reload restores the arrangement", () => {
  const storage = memoryStorage();
  const state = toggleWidget(setWidgetSize(DEFAULT_WIDGET_STATE, "disk", "l"), "timer");
  assert.equal(writeWidgetState(state, storage), true);
  const back = readWidgetState(storage);
  assert.deepEqual(back.enabled, state.enabled);
  assert.equal(sizeOf(back, "disk"), "l");
});

test("every widget id is usable as a key without colliding", () => {
  const ids = WIDGET_META.map((w) => w.id as WidgetId);
  assert.equal(new Set(ids).size, ids.length, "no duplicate ids");
});

test("picker add reveals an intentionally empty or hidden desktop", () => {
  for (const enabled of [[], ["disk"]] satisfies WidgetId[][]) {
    const hidden: WidgetState = { on: false, enabled, sizes: { clock: "l" } };
    const added = toggleWidgetFromPicker(hidden, "clock");
    const storage = memoryStorage();
    assert.equal(writeWidgetState(added, storage), true);
    assert.deepEqual(readWidgetState(storage), {
      on: true,
      enabled: [...enabled, "clock"],
      sizes: { clock: "l" },
    });
  }
});

test("picker removes saved legacy widgets without making them available to add", () => {
  const hidden: WidgetState = { on: false, enabled: ["timer"], sizes: { timer: "s" } };
  const removed = toggleWidgetFromPicker(hidden, "timer");
  assert.deepEqual(removed, { ...hidden, enabled: [] });
  assert.equal(toggleWidgetFromPicker(removed, "timer"), removed);
});
