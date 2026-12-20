import assert from "node:assert/strict";
import fc from "fast-check";
import { it } from "vitest";
import { verifyRestoredRust } from "./lib/rust-runtime.mjs";

it("never upgrades a mismatch or an exhausted readiness check into success", async () => {
  const state = fc.constantFrom("missing", "unverified", "stale", "different", "matched", "standalone");
  await fc.assert(fc.asyncProperty(fc.array(state, { minLength: 4, maxLength: 14 }), async states => {
    let calls = 0;
    const delays: number[] = [];
    const result = await verifyRestoredRust(async () => states[calls++], async (ms: number) => { delays.push(ms); });
    const firstTerminal = states.slice(0, 4).findIndex(s => s !== "missing" && s !== "unverified");
    const expected = firstTerminal < 0 ? 3 : firstTerminal;
    assert.equal(result, states[expected]);
    assert.equal(calls, expected + 1);
    assert.deepEqual(delays, [200, 400, 800].slice(0, expected));
  }), { seed: 52403, numRuns: 250 });
});
