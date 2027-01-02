// Synthetic agent-profile stores, config files and sessions for the differential check.
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signed } from "./rust-port-home.mjs";
import { SECRET, device, session } from "./rust-port-shadow.mjs";

export const PATH = "/api/v1/agent-profiles";
export const MARKER = "agent_profiles";
export const PRINCIPAL = `web:${device(1)}`;
export const PROFILE_ID = "profile_00000000-0000-4000-8000-000000000001";
export const PROFILE_ID_2 = "profile_00000000-0000-4000-8000-000000000002";
export const TIME = "2027-01-02T00:00:00.000Z";
export const FIELDS = ["allow", "cache-control", "cdn-cache-control", "cloudflare-cdn-cache-control", "content-type",
  "permissions-policy", "referrer-policy", "set-cookie", "strict-transport-security", "x-content-type-options", "x-robots-tag"];

export function normalizeReply(reply) {
  return { status: reply.status, body: reply.body,
    headers: Object.fromEntries(FIELDS.map(name => [name, reply.headers[name] ?? null])) };
}
export function profileHash(principal = PRINCIPAL) { return createHash("sha256").update(principal).digest("hex"); }
export function profileFile(home, principal = PRINCIPAL, root = join(home, ".mso/agent-profiles")) {
  return join(root, `${profileHash(principal)}.json`);
}
export function resetStores(home) {
  for (const relative of [".mso/agent-profiles", ".mso/profiles-real", ".mso/profile-target.json", ".mso/config.json"]) {
    rmSync(join(home, relative), { recursive: true, force: true });
  }
}
export function ensureStoreDir(home, mode = 0o700) {
  const dir = join(home, ".mso/agent-profiles");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, mode);
  return dir;
}
export function writeProfileRaw(home, raw, { mode = 0o600, principal = PRINCIPAL, dir = null } = {}) {
  if (dir !== null) { mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700); } else ensureStoreDir(home);
  const file = profileFile(home, principal, dir ?? join(home, ".mso/agent-profiles"));
  writeFileSync(file, raw, { mode }); chmodSync(file, mode);
  return file;
}
export function writeConfigRaw(home, raw, mode = 0o600) {
  mkdirSync(join(home, ".mso"), { recursive: true, mode: 0o700 });
  const file = join(home, ".mso/config.json");
  writeFileSync(file, raw, { mode }); chmodSync(file, mode);
  return file;
}
export function canonicalConfig(overrides = {}) {
  const merged = {
    name: "Reader", avatar: "RR", instructions: "Inspect the requested repository.", runtime: "mso-readonly",
    model: { provider: "owner-provider", model: "exact/model" }, tools: ["fs_read"], ...overrides,
  };
  const config = { name: merged.name, avatar: merged.avatar, instructions: merged.instructions, runtime: merged.runtime,
    model: { provider: merged.model.provider, model: merged.model.model }, tools: merged.tools };
  if (merged.runtime === "acp-cli") {
    config.acp = { driver: merged.acp.driver, ...(merged.acp.instance !== undefined ? { instance: merged.acp.instance } : {}) };
  }
  return config;
}
export function profileRow(overrides = {}) {
  const config = overrides.config ?? canonicalConfig();
  const enabled = overrides.enabled ?? true;
  const row = { id: overrides.id ?? PROFILE_ID, owner: overrides.owner ?? PRINCIPAL, revision: overrides.revision ?? 1,
    createdAt: overrides.createdAt ?? TIME, updatedAt: overrides.updatedAt ?? TIME, enabled, config,
    history: overrides.history ?? [{ revision: 1, at: overrides.at ?? TIME, actor: overrides.actor ?? PRINCIPAL,
      action: overrides.action ?? "create", reason: overrides.reason ?? "Created fixture profile", config, enabled }] };
  if (overrides.clonedFrom !== undefined) row.clonedFrom = overrides.clonedFrom;
  return row;
}
export function profileStore(overrides = {}) {
  const profiles = overrides.profiles ?? [profileRow()];
  return { version: overrides.version ?? 1, revision: overrides.revision ?? profiles.reduce((sum, row) => sum + row.revision, 0),
    defaultProfileId: overrides.defaultProfileId === undefined ? profiles[0]?.id ?? null : overrides.defaultProfileId, profiles };
}
export const owner = signed(1), operator = signed(2), viewer = signed(3), revoked = signed(4);
const signedWith = fields => ({ Cookie: "__Host-session=" + session(fields) });
export const expired = signedWith({ expires_at: 1 });
export const unknownDevice = signedWith({ device_id: device(9) });
export const oldEpoch = signedWith({ cookie_epoch: "old-epoch-00000000" });
export const wrongScope = signedWith({ cookie_scope: "domain:example.com" });
export const issuedBeforeApproval = signedWith({ issued_at: 999 });
export const legacyOwner = { Cookie: "session=" + session() };
export const crossSite = { "Sec-Fetch-Site": "cross-site" };
export const sameOrigin = { "Sec-Fetch-Site": "same-origin" };
export const originMatch = { Origin: "https://mso.example.com:443" };
export const originOther = { Origin: "https://elsewhere.test" };
export const badSignature = { Cookie: "session=bad.signature" };
export const forgedSignature = { Cookie: "session=" + session({}, SECRET + "-other") };
export const invalidThenOwner = { Cookie: `__Host-session=bad.signature; session=${session()}` };
export const ephemeralViewer = { Cookie: "session=" + session({ issued_at: Date.now() - 1000, expires_at: Date.now() + 60_000,
  ephemeral_viewer: true, device_id: "ephemeral-viewer-" + "a".repeat(32) }) };
export const forgedHeader = { "X-MSO-Native-Authorized": PATH };
export const bearerOnly = { Authorization: "Bearer " + session() };
export const alternateHost = { ...owner, Host: "other.test" };
export const viewerHost = { ...owner, Host: "camoufox.example.com" };

function withBase(home, prepare) {
  resetStores(home); mkdirSync(join(home, ".mso"), { recursive: true, mode: 0o700 });
  if (prepare) prepare(home);
}
const request = (headers, target = PATH, method = "GET", kind = "native") => ({ headers, target, method, kind });

export function agentProfileStates() {
  const states = [];
  const add = (name, setup, requests) => states.push({ name, setup, requests });
  add("auth and edge defaults", home => withBase(home, h => ensureStoreDir(h)), [
    request(owner), request(owner, PATH + "/"), request(owner, PATH + "?x=1"), request(owner, PATH + "/?test=1"),
    request(owner, PATH, "HEAD"), request(owner, PATH + "/", "HEAD"), request({}), request({}, PATH + "/"),
    request({}, PATH, "HEAD"), request(operator), request(viewer), request(revoked), request(expired),
    request(unknownDevice), request(oldEpoch), request(wrongScope), request(issuedBeforeApproval),
    request(legacyOwner), request(forgedHeader), request(bearerOnly),
    request(owner, PATH, "PUT"), request(sameOrigin, PATH, "PUT"), request({}, PATH, "PUT"),
    request(crossSite, PATH, "PATCH"), request(crossSite, PATH, "DELETE"), request(originMatch, PATH, "DELETE"),
    request(originOther, PATH, "DELETE"), request(owner, PATH, "OPTIONS"), request(crossSite, PATH, "POST"),
    request({}, PATH, "POST"), request(owner, PATH, "TRACE"),
    request(owner, "http://mso.example.com" + PATH, "GET"), request(viewerHost),
    request(badSignature, PATH, "GET", "fallback"), request(forgedSignature, PATH, "GET", "fallback"),
    request(invalidThenOwner, PATH, "GET", "fallback"), request(ephemeralViewer, PATH, "GET", "fallback"),
    request(alternateHost, PATH, "GET", "fallback"),
  ]);
  const store = profileStore();
  const canonical = canonicalConfig();
  const row = profileRow({ config: canonical });
  const rawOrder = `{"profiles":[${JSON.stringify(row)}],"defaultProfileId":${JSON.stringify(PROFILE_ID)},"revision":1,"version":1}`;
  const acp = profileStore({ profiles: [profileRow({ config: canonicalConfig({ runtime: "acp-cli",
    acp: { driver: "opencode", instance: "acp_fixture" }, tools: [] }) })] });
  const good = [["valid profile store", JSON.stringify(store)], ["valid store preserves key order", rawOrder],
    ["valid ACP store", JSON.stringify(acp)], ["null default profile", JSON.stringify(profileStore({ defaultProfileId: null }))]];
  for (const [name, raw] of good) {
    add(name, home => withBase(home, h => writeProfileRaw(h, raw)), name === "valid profile store" ? [request(owner), request(viewer), request({})] : [request(owner)]);
  }
  const history = overrides => profileRow({ history: [{ revision: 1, at: TIME, actor: PRINCIPAL, action: "create", reason: "ok", config: canonical, enabled: true, ...overrides }] });
  const mismatch = profileRow({ config: { ...canonical, name: "Other" }, history: [{ revision: 1, at: TIME, actor: PRINCIPAL,
    action: "create", reason: "ok", config: canonical, enabled: true }] });
  const malformed = [
    ["non string history date", JSON.stringify(profileStore({ profiles: [profileRow({ history: [{ revision: 1, at: 123, actor: PRINCIPAL, action: "create", reason: "ok", config: canonical, enabled: true }] })] })), 500, "invalid_profile_history"],
    ["empty store file", "", 500, "profile_store_invalid_shape"], ["corrupt store JSON", "{", 500, "profile_store_unavailable"],
    ["invalid UTF-8 store", Buffer.from([0x7b, 0xff, 0x7d]), 500, "profile_store_unavailable"],
    ["null store", "null", 400, "profile_object_required"], ["array store", "[]", 400, "profile_object_required"],
    ["string store", '"hi"', 400, "profile_object_required"],
    ["wrong store version", JSON.stringify(profileStore({ version: 2 })), 500, "invalid_profile_store"],
    ["extra store field", JSON.stringify({ ...store, extra: true }), 400, "unsupported_profile_field"],
    ["bad record id", JSON.stringify(profileStore({ profiles: [profileRow({ id: "profile_bad" })] })), 500, "invalid_profile_record"],
    ["duplicate record id", JSON.stringify(profileStore({ revision: 2, profiles: [profileRow(), profileRow()] })), 500, "invalid_profile_record"],
    ["wrong record owner", JSON.stringify(profileStore({ profiles: [profileRow({ owner: "web:bbbbbbbbbbbbbbbb" })] })), 500, "invalid_profile_record"],
    ["non boolean enabled", JSON.stringify(profileStore({ profiles: [profileRow({ enabled: "yes" })] })), 500, "invalid_profile_record"],
    ["extra record field", JSON.stringify(profileStore({ profiles: [{ ...profileRow(), extra: true }] })), 400, "unsupported_profile_field"],
    ["fractional revision", JSON.stringify(profileStore({ profiles: [profileRow({ revision: 1.5 })] })), 400, "invalid_profile_revision"],
    ["history length mismatch", JSON.stringify(profileStore({ revision: 2, profiles: [profileRow({ revision: 2 })] })), 500, "invalid_profile_history"],
    ["invalid history action", JSON.stringify(profileStore({ profiles: [profileRow({ action: "rename" })] })), 500, "invalid_profile_history"],
    ["invalid history date", JSON.stringify(profileStore({ profiles: [profileRow({ at: "not-a-date" })] })), 500, "invalid_profile_history"],
    ["extra history field", JSON.stringify(profileStore({ profiles: [profileRow({ history: history({ extra: 1 }).history })] })), 400, "unsupported_profile_field"],
    ["empty history reason", JSON.stringify(profileStore({ profiles: [profileRow({ reason: "   " })] })), 400, "invalid_profile_reason"],
    ["history config unsupported tool", JSON.stringify(profileStore({ profiles: [profileRow({ history: history({ config: { ...canonical, tools: ["exec_run"] } }).history })] })), 422, "profile_tool_unsupported"],
    ["head config mismatch", JSON.stringify(profileStore({ profiles: [mismatch] })), 500, "invalid_profile_head"],
    ["head config missing", JSON.stringify({ ...store, profiles: [{ ...profileRow(), config: undefined }] }), 400, "profile_object_required"],
    ["head updated mismatch", JSON.stringify(profileStore({ profiles: [profileRow({ updatedAt: "2027-01-02T00:00:01.000Z" })] })), 500, "invalid_profile_head"],
    ["invalid clone id", JSON.stringify(profileStore({ profiles: [profileRow({ clonedFrom: { id: "profile_bad", revision: 1 } })] })), 500, "invalid_profile_clone"],
    ["invalid clone revision", JSON.stringify(profileStore({ profiles: [profileRow({ clonedFrom: { id: PROFILE_ID, revision: 1.5 } })] })), 400, "invalid_profile_revision"],
    ["extra clone field", JSON.stringify(profileStore({ profiles: [profileRow({ clonedFrom: { id: PROFILE_ID, revision: 1, extra: true } })] })), 400, "unsupported_profile_field"],
    ["missing default profile", JSON.stringify(profileStore({ defaultProfileId: PROFILE_ID_2 })), 500, "invalid_profile_default"],
    ["store revision mismatch", JSON.stringify({ ...store, revision: 2 }), 500, "invalid_profile_store_revision"],
  ];
  for (const [name, raw, status, code] of malformed) {
    add(name, home => withBase(home, h => writeProfileRaw(h, raw)), [{ ...request(owner), expectedError: code, expectedStatus: status }]);
  }
  const alternateDate = "Jan 1 2027";
  const alternateStore = JSON.stringify(profileStore({ profiles: [profileRow({ at: alternateDate, createdAt: alternateDate, updatedAt: alternateDate })] }));
  add("alternate V8 history date delegates", home => withBase(home, h => writeProfileRaw(h, alternateStore)), [request(owner, PATH, "GET", "fallback")]);
  const numericDate = JSON.stringify(profileStore({ profiles: [profileRow({ at: "123456789" })] }));
  add("invalid numeric history date delegates", home => withBase(home, h => writeProfileRaw(h, numericDate)), [request(owner, PATH, "GET", "fallback")]);
  add("unsafe store mode", home => withBase(home, h => writeProfileRaw(h, JSON.stringify(store), { mode: 0o644 })), [request(owner)]);
  add("symlinked store file", home => withBase(home, h => {
    const dir = ensureStoreDir(h); const target = join(h, ".mso/profile-target.json");
    writeFileSync(target, JSON.stringify(store), { mode: 0o600 }); chmodSync(target, 0o600);
    symlinkSync(target, profileFile(h, PRINCIPAL, dir));
  }), [request(owner)]);
  add("symlinked store parent", home => withBase(home, h => {
    const real = join(h, ".mso/profiles-real"); mkdirSync(real, { recursive: true, mode: 0o700 }); chmodSync(real, 0o700);
    const file = profileFile(h, PRINCIPAL, real); writeFileSync(file, JSON.stringify(store), { mode: 0o600 }); chmodSync(file, 0o600);
    symlinkSync("profiles-real", join(h, ".mso/agent-profiles"));
  }), [request(owner)]);
  add("directory at store path", home => withBase(home, h => {
    const dir = ensureStoreDir(h); mkdirSync(profileFile(h, PRINCIPAL, dir), { mode: 0o700 });
  }), [request(owner)]);
  add("oversize store file", home => withBase(home, h => writeProfileRaw(h, " ".repeat(4 * 1024 * 1024 + 1))), [request(owner)]);
  add("group writable store parent", home => withBase(home, h => {
    const dir = ensureStoreDir(h, 0o777); const file = profileFile(h, PRINCIPAL, dir);
    writeFileSync(file, JSON.stringify(store), { mode: 0o600 }); chmodSync(file, 0o600);
  }), [request(owner)]);
  const configs = [
    ["missing config", null], ["corrupt config", "{"], ["array config", "[]"], ["null config", "null"],
    ["string config", '"hi"'], ["number config", "12"], ["provider only config", '{"provider":"openai"}'],
    ["model only config", '{"model":"custom/model"}'], ["both config", '{"provider":"openrouter","model":"openai/gpt-4o"}'],
    ["empty config strings", '{"provider":"","model":""}'], ["unknown provider config", '{"provider":"none-such"}'],
    ["null and false config", '{"provider":null,"model":false}'], ["number model config", '{"provider":"anthropic","model":123}'],
    ["object model config", '{"provider":"anthropic","model":{"x":1}}'],
    ["secret config", '{"provider":"google","model":"gemini-x","keys":{"anthropic":"secret-value"}}'],
    ["constructor provider config", '{"provider":"constructor"}'], ["proto provider config", '{"provider":"__proto__"}'],
  ];
  for (const [name, raw] of configs) {
    add(name, home => withBase(home, h => { ensureStoreDir(h); if (raw !== null) writeConfigRaw(h, raw); }), [request(owner)]);
  }
  return states;
}

export const UNPORTED = [
  [PATH, "POST", { ...owner, ...sameOrigin }], [PATH + "/", "POST", { ...owner, ...sameOrigin }],
  [PATH + "?x=1", "POST", { ...owner, ...sameOrigin }], ["/api/v1/agent-profiles/browser", "GET", owner],
  ["/api/v1/agent-profiles/browser", "POST", { ...owner, ...sameOrigin }], ["/api/v1/agent-profiles/browser/", "GET", owner],
  ["/api/v1/agent-profiles/run", "POST", { ...owner, ...sameOrigin }], [PATH + "/extra", "GET", owner],
  [PATH + "//", "GET", owner], ["/api/v1/agent-profilesX", "GET", owner],
];
