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

test("provider configuration is not model entitlement, and the UI never gets the credential", async () => {
  const cfg = key("unknown");
  const c = account(cfg);
  assert.equal(await allowed(cfg, c, "gpt-4o", c.revision), false);
  assert.equal((await alfaStatus(cfg, c)).status, "unverified");
  await assert.rejects(preferencePatch(cfg, c, "gpt-4o", true, c.revision), StaleConnection);
  const status = await alfaStatus(cfg, list(cfg));
  assert.deepEqual(status.models, ["gpt-4o", "gpt-4o-mini"]);
  assert.doesNotMatch(JSON.stringify(status), /synthetic-|apiKey|oauthTokens/);
  assert.equal(await allowed(cfg, c, "unlisted", c.revision), false);
  assert.equal(await allowed(cfg, c, "gpt-4o", ""), false);
  assert.equal(await allowed(cfg, c, "gpt-4o", c.revision), true);
});

test("same model A → B → A requires fresh consent and restores account-scoped choices", async () => {
  let cfg: OsConfig = key("first");
  const a = list(cfg);
  cfg = { ...cfg, ...await preferencePatch(cfg, a, "gpt-4o", false, a.revision) };
  assert.equal(await allowed(cfg, a, "gpt-4o", a.revision), false);
  cfg = { ...cfg, ...withCredentialEpochs(cfg, key("second")) };
  const b = list(cfg);
  assert.equal(await allowed(cfg, b, "gpt-4o", b.revision), true);
  await assert.rejects(preferencePatch(cfg, b, "gpt-4o", true, a.revision), StaleConnection);
  cfg = { ...cfg, ...withCredentialEpochs(cfg, key("first")) };
  assert.notEqual(account(cfg).revision, a.revision);
  assert.equal((await alfaStatus(cfg, account(cfg))).status, "unverified");
  assert.deepEqual((await alfaStatus(cfg, list(cfg))).disabled, ["gpt-4o"]);
});

test("out-of-order and failed verification cannot revive an older successful listing", async () => {
  const cfg = key("race");
  const c = list(cfg);
  const earlier = beginListing(c);
  const newer = beginListing(c);
  assert.equal(finishListing(c, newer, []), false);
  assert.equal(finishListing(c, earlier, ["gpt-4o"]), false);
  assert.equal(await allowed(cfg, c, "gpt-4o", c.revision), false);
});

test("custom declarations and public provider catalogs never grant access", async () => {
  const cfg = { keys: { google: "synthetic", custom: "synthetic" } };
  for (const provider of ["google", "custom"]) {
    const c = connection(cfg, provider);
    assert.equal((await alfaStatus(cfg, c)).status, "unsupported");
    assert.throws(() => beginListing(c));
  }
});

test("expired OAuth and malformed preferences fail closed", async () => {
  const cfg: OsConfig = { oauthTokens: { "openai-codex": { kind: "oauth", access: "synthetic", accountId: "fixture", expires: Date.now() - 1 } } };
  const c = connection(cfg, "openai-codex");
  assert.equal(finishListing(c, beginListing(c), ["model"]), false);
  assert.equal(await allowed(cfg, c, "model", c.revision), false);
  assert.equal(validPreferences({ alfaPreferences: { seed: "invalid", accounts: {} } }), false);
});

test("a rotating access token alone never identifies an Alfa account", async () => {
  for (const accountId of [undefined, "", "   "]) {
    for (const access of ["first", "refreshed"]) {
      const cfg: OsConfig = { oauthTokens: { "openai-codex": { kind: "oauth", access, expires: Date.now() + 100_000, accountId } } };
      const c = connection(cfg, "openai-codex");
      assert.equal((await alfaStatus(cfg, c)).status, "unsupported");
      assert.throws(() => beginListing(c));
    }
  }
});

test("revisions survive JSON reloads and invalidate a changed and restored environment key", async () => {
  const env = (key: string) => connection({}, "openai", key);
  const a = env("synthetic-environment");
  assert.match(a.revision, /^[0-9a-f]{64}$/);
  assert.equal(finishListing(a, beginListing(a), ["gpt-4o"]), true);
  assert.equal(env("synthetic-environment").revision, a.revision);
  const b = env("synthetic-other");
  assert.notEqual(a.revision, b.revision);
  assert.equal(await allowed({}, a, "gpt-4o", a.revision), false);
  assert.notEqual(env("synthetic-environment").revision, a.revision);
  assert.equal(account(JSON.parse(JSON.stringify(key("saved")))).revision, account(key("saved")).revision);
});

test("legacy preferences migrate only the matching account on an explicit write", async () => {
  const legacy = "bef864d39e62ba81eb64b65628ce508d370664707c53956b478b02b61577b30a";
  const other = "2".repeat(64);
  const cfg = { ...key("legacy"), alfaPreferences: { seed: "1".repeat(64),
    accounts: { [legacy]: ["openai/gpt-4o"], [other]: ["openai/gpt-4o-mini"] } } };
  const c = list(cfg);
  assert.equal(await allowed(cfg, c, "gpt-4o", c.revision), false);
  const prefs = (await preferencePatch(cfg, c, "gpt-4o-mini", false, c.revision)).alfaPreferences!;
  assert.equal(prefs.accounts[legacy], undefined);
  assert.deepEqual(prefs.accounts[other], ["openai/gpt-4o-mini"]);
  const id = Object.keys(prefs.accounts).find(k => k !== other)!;
  assert.match(id, /^s1:[a-f0-9]{64}$/);
  assert.deepEqual(prefs.accounts[id], ["openai/gpt-4o", "openai/gpt-4o-mini"]);
  assert.doesNotMatch(JSON.stringify(prefs), /synthetic/);
});

test("OAuth rotation invalidates proof while preserving only the same account's choices", async () => {
  const provider = "openai-codex";
  const snapshot = (access: string, accountId: string): OsConfig => ({ oauthTokens: {
    [provider]: { kind: "oauth", access, refresh: "synthetic-refresh", accountId, expires: Date.now() + 200_000 },
  } });
  const grant = (cfg: OsConfig) => {
    const c = connection(cfg, provider);
    assert.equal(finishListing(c, beginListing(c), ["model"]), true);
    return c;
  };
  const first = snapshot("synthetic-old", "acct_one");
  const a = grant(first);
  const prefs = await preferencePatch(first, a, "model", false, a.revision);
  const fresh = { ...snapshot("synthetic-new", "acct_one"), ...prefs };
  const b = connection(fresh, provider);
  assert.notEqual(b.revision, a.revision);
  assert.equal(connection(JSON.parse(JSON.stringify(fresh)), provider).revision, b.revision);
  assert.equal((await alfaStatus(fresh, b)).status, "unverified");
  const status = await alfaStatus(fresh, grant(fresh));
  assert.deepEqual(status.disabled, ["model"]);
  assert.doesNotMatch(JSON.stringify([status, prefs]), /acct_one|synthetic|refresh/);
  const other = { ...snapshot("synthetic-third", "acct_two"), ...prefs };
  assert.deepEqual((await alfaStatus(other, grant(other))).disabled, []);
});

test("a new probe during preference derivation revokes pending reads and writes", async () => {
  const cfg = { ...key("pending"), alfaPreferences: { seed: "a".repeat(64), accounts: {} } };
  const c = list(cfg);
  const read = allowed(cfg, c, "gpt-4o", c.revision);
  const write = preferencePatch(cfg, c, "gpt-4o", false, c.revision);
  beginListing(c);
  await assert.rejects(write, StaleConnection);
  assert.equal(await read, false);
  assert.deepEqual(cfg.alfaPreferences.accounts, {});
});

test("seeded preferences separate providers and respect the Anthropic key alias", async () => {
  const cfg = { ...key("same"), anthropicApiKey: "synthetic-same", alfaPreferences: { seed: "b".repeat(64), accounts: {} } };
  const a = list(cfg);
  const b = connection(cfg, "anthropic");
  assert.equal(finishListing(b, beginListing(b), ["claude-test"]), true);
  const one = await preferencePatch(cfg, a, "gpt-4o", false, a.revision);
  const two = await preferencePatch({ ...cfg, ...one }, b, "claude-test", false, b.revision);
  assert.equal(Object.keys(two.alfaPreferences!.accounts).length, 2);
  assert.notEqual(connection({ anthropicApiKey: "synthetic-changed" }, "anthropic").revision, b.revision);
  assert.equal(validPreferences({ alfaPreferences: { seed: "a".repeat(64), accounts: { malformed: [] } } }), false);
});
