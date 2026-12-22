import assert from "node:assert/strict";
import test from "node:test";
import { createAccountController, type AccountState } from "../src/lib/auth/account-api.ts";

const bridge = { mode: "web", apiBaseOrigin: "" } as never;
const profile = { name: "Owner", icon: { type: "preset", id: "user" } };

function harness() {
  const states: AccountState[] = [];
  const calls: string[] = [];
  let finish: ((res: Response) => void) | undefined;
  let aborted = false;
  const fetcher = ((url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`);
    if (!String(url).endsWith("/password")) return Promise.resolve(Response.json(profile));
    return new Promise<Response>((resolve, reject) => {
      finish = resolve;
      init.signal?.addEventListener("abort", () => { aborted = true; reject(init.signal?.reason); });
    });
  }) as unknown as typeof fetch;
  const controller = createAccountController((next) => states.push(next), fetcher, bridge);
  return { controller, states, calls, finish: () => finish?.(Response.json({ ok: true })), aborted: () => aborted };
}

test("a refresh or rename never abandons a password rotation in flight", async () => {
  const h = harness();
  await h.controller.refresh();
  assert.equal(h.states.at(-1)?.kind, "ready");
  const rotation = h.controller.rotatePassword({ currentPassword: "old-pass1", newPassword: "new-pass1", confirmPassword: "new-pass1" });
  await h.controller.refresh();
  assert.equal(await h.controller.saveDisplayName("Someone"), false);
  assert.equal(h.aborted(), false, "the host may already have rotated the password");
  h.finish();
  assert.equal(await rotation, true);
  const last = h.states.at(-1);
  assert.ok(last?.kind === "ready" && last.passwordRotated && last.notice?.includes("password updated"));
  assert.deepEqual(h.calls, ["GET /api/auth/account", "POST /api/auth/password"]);
  h.controller.dispose();
});
