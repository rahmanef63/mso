import assert from "node:assert/strict";
import { test } from "vitest";
import {
  allowed, alfaStatus, beginListing, connection, finishListing, preferencePatch, StaleConnection,
  validPreferences, withCredentialEpochs,
} from "./alfa-access";
import type { OsConfig } from "./store-types";

const key = (label: string) => ({ keys: { openai: "synthetic-" + label } });
const account = (cfg: OsConfig) => connection(cfg, "openai");
function list(cfg: OsConfig) {
  const c = account(cfg);
  assert.equal(finishListing(c, beginListing(c), ["gpt-4o", "gpt-4o-mini", "gpt-4o", "gpt-4o-realtime", "bad model", "embedding"]), true);
  return c;
}

test("provider configuration is not model entitlement, and the UI never gets the credential", () => {
  const cfg = key("unknown");
  const c = account(cfg);
  assert.equal(allowed(cfg, c, "gpt-4o", c.revision), false);
  assert.equal(alfaStatus(cfg, c).status, "unverified");
  assert.throws(() => preferencePatch(cfg, c, "gpt-4o", true, c.revision), StaleConnection);
  const status = alfaStatus(cfg, list(cfg));
  assert.deepEqual(status.models, ["gpt-4o", "gpt-4o-mini"]);
  assert.doesNotMatch(JSON.stringify(status), /synthetic-|apiKey|oauthTokens/);
  assert.equal(allowed(cfg, c, "unlisted", c.revision), false);
  assert.equal(allowed(cfg, c, "gpt-4o", ""), false);
  assert.equal(allowed(cfg, c, "gpt-4o", c.revision), true);
});

test("same model A → B → A requires fresh consent and restores account-scoped choices", () => {
  let cfg: OsConfig = key("first");
  const a = list(cfg);
  cfg = { ...cfg, ...preferencePatch(cfg, a, "gpt-4o", false, a.revision) };
  assert.equal(allowed(cfg, a, "gpt-4o", a.revision), false);
  cfg = { ...cfg, ...withCredentialEpochs(cfg, key("second")) };
  const b = list(cfg);
  assert.equal(allowed(cfg, b, "gpt-4o", b.revision), true);
  assert.throws(() => preferencePatch(cfg, b, "gpt-4o", true, a.revision), StaleConnection);
  cfg = { ...cfg, ...withCredentialEpochs(cfg, key("first")) };
  assert.notEqual(account(cfg).revision, a.revision);
  assert.equal(alfaStatus(cfg, account(cfg)).status, "unverified");
  assert.deepEqual(alfaStatus(cfg, list(cfg)).disabled, ["gpt-4o"]);
});

test("out-of-order and failed verification cannot revive an older successful listing", () => {
  const cfg = key("race");
  const c = list(cfg);
  const earlier = beginListing(c);
  const newer = beginListing(c);
  assert.equal(finishListing(c, newer, []), false);
  assert.equal(finishListing(c, earlier, ["gpt-4o"]), false);
  assert.equal(allowed(cfg, c, "gpt-4o", c.revision), false);
});

test("custom declarations and public provider catalogs never grant access", () => {
  const cfg = { keys: { google: "synthetic", custom: "synthetic" } };
  for (const provider of ["google", "custom"]) {
    const c = connection(cfg, provider);
    assert.equal(alfaStatus(cfg, c).status, "unsupported");
    assert.throws(() => beginListing(c));
  }
});

test("expired OAuth and malformed preferences fail closed", () => {
  const cfg: OsConfig = { oauthTokens: { "openai-codex": { kind: "oauth", access: "synthetic", accountId: "fixture", expires: Date.now() - 1 } } };
  const c = connection(cfg, "openai-codex");
  assert.equal(finishListing(c, beginListing(c), ["model"]), false);
  assert.equal(allowed(cfg, c, "model", c.revision), false);
  assert.equal(validPreferences({ alfaPreferences: { seed: "invalid", accounts: {} } }), false);
});

test("a rotating access token alone never identifies an Alfa account", () => {
  for (const accountId of [undefined, "", "   "]) {
    for (const access of ["first", "refreshed"]) {
      const cfg: OsConfig = { oauthTokens: { "openai-codex": { kind: "oauth", access, expires: Date.now() + 100_000, accountId } } };
      const c = connection(cfg, "openai-codex");
      assert.equal(alfaStatus(cfg, c).status, "unsupported");
      assert.throws(() => beginListing(c));
    }
  }
});
