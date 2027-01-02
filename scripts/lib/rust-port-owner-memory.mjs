// Synthetic owner memory stores and sessions for the differential check.
import { chmodSync, linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signed } from "./rust-port-home.mjs";
import { SECRET, device, session } from "./rust-port-shadow.mjs";

export const PATH = "/api/memory";
export const MARKER = "memory";
export const FIELDS = ["allow", "cache-control", "cdn-cache-control", "cloudflare-cdn-cache-control", "content-type",
  "permissions-policy", "referrer-policy", "set-cookie", "strict-transport-security", "x-content-type-options", "x-robots-tag"];

export function normalizeReply(reply) {
  return { status: reply.status, body: reply.body,
    headers: Object.fromEntries(FIELDS.map(name => [name, reply.headers[name] ?? null])) };
}
export function memoryFile(home) { return join(home, ".mso/memory.json"); }
export function resetMemory(home) {
  for (const relative of [".mso/memory.json", ".mso/memory.json.fixture", ".mso/memory-target.json"]) {
    rmSync(join(home, relative), { recursive: true, force: true });
  }
}
export function writeMemoryRaw(home, raw, { mode = 0o600 } = {}) {
  mkdirSync(join(home, ".mso"), { recursive: true, mode: 0o700 });
  const file = memoryFile(home);
  writeFileSync(file, raw, { mode }); chmodSync(file, mode);
  return file;
}
export const owner = signed(1), operator = signed(2), viewer = signed(3), revoked = signed(4);
const signedWith = fields => ({ Cookie: "__Host-session=" + session(fields) });
export const expired = signedWith({ expires_at: 1 });
export const unknownDevice = signedWith({ device_id: device(9) });
export const oldEpoch = signedWith({ cookie_epoch: "old-epoch-00000000" });
export const wrongScope = signedWith({ cookie_scope: "domain:example.com" });
export const issuedBeforeApproval = signedWith({ issued_at: 999 });
export const legacyOwner = { Cookie: "session=" + session() };
export const validThenBad = { Cookie: `__Host-session=${session()}; session=bad.signature` };
export const crossSite = { "Sec-Fetch-Site": "cross-site" };
export const sameOrigin = { "Sec-Fetch-Site": "same-origin" };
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

const request = (headers, target = PATH, method = "GET", kind = "native") => ({ headers, target, method, kind });
const store = (raw, options) => home => { resetMemory(home); writeMemoryRaw(home, raw, options); };
const failure = { expectedError: "Internal Server Error", expectedStatus: 500 };

export function memoryStates() {
  const states = [];
  const add = (name, setup, requests) => states.push({ name, setup, requests });
  add("auth and edge defaults", home => resetMemory(home), [
    request(owner), request(owner, PATH + "/"), request(owner, PATH + "?x=1"), request(owner, PATH + "/?test=1"),
    request(owner, PATH, "HEAD"), request(owner, PATH + "/", "HEAD"), request({}), request({}, PATH + "/"),
    request({}, PATH, "HEAD"), request(operator), request(viewer), request(revoked), request(expired),
    request(unknownDevice), request(oldEpoch), request(wrongScope), request(issuedBeforeApproval),
    request(legacyOwner), request(validThenBad), request({ ...owner, ...crossSite }), request(forgedHeader),
    request(bearerOnly), request(owner, PATH, "PUT"), request(sameOrigin, PATH, "PUT"), request(crossSite, PATH, "PUT"),
    request(owner, PATH, "PATCH"), request(crossSite, PATH, "PATCH"), request(crossSite, PATH, "DELETE"),
    request({ ...owner, ...crossSite }, PATH, "DELETE"), request(originOther, PATH, "DELETE"),
    request(owner, PATH, "OPTIONS"), request(crossSite, PATH, "POST"), request({}, PATH, "POST"),
    request(owner, PATH, "TRACE"), request(owner, "http://mso.example.com" + PATH, "GET"), request(viewerHost),
    request(badSignature, PATH, "GET", "fallback"), request(forgedSignature, PATH, "GET", "fallback"),
    request(invalidThenOwner, PATH, "GET", "fallback"), request(ephemeralViewer, PATH, "GET", "fallback"),
    request(alternateHost, PATH, "GET", "fallback"),
  ]);
  const a = { id: "mem_a", text: "example", createdAt: 7 };
  const b = { id: "mem_B-1", text: "🧪".repeat(250), createdAt: 7 };
  const c = { id: "mem_" + "x".repeat(80), text: "newest", createdAt: Number.MAX_SAFE_INTEGER };
  add("valid sorted projection", store(JSON.stringify([{ ...a, secret: "drop" }, b, c])), [request(owner), request(viewer)]);
  add("duplicate keys and numeric forms", store(
    '[{"id":"mem_a","text":"first","text":"example","createdAt":-0},{"id":"mem_b","text":"b","createdAt":7.0,"extra":[1]}]'
  ), [request(owner)]);
  const split = { id: "mem_s", text: ("x".repeat(499) + "🧪").slice(0, 500), createdAt: 4 };
  add("lone surrogates", store(JSON.stringify([
    { id: "mem_l", text: "left\ud800right", createdAt: 2 },
    split,
    { id: "mem_m", text: "\ud800".repeat(500), createdAt: 3 },
  ])), [request(owner)]);
  add("invalid UTF-8 in text", store(Buffer.concat([
    Buffer.from('[{"id":"mem_a","text":"a'), Buffer.from([0xff]), Buffer.from('b","createdAt":1}]'),
  ])), [request(owner)]);
  add("exact byte limit", store("[]".padEnd(2 * 1024 * 1024)), [request(owner)]);
  add("thousand records", store(JSON.stringify(Array(1000).fill(a))), [request(owner)]);
  const malformed = [
    ["empty file", ""], ["corrupt JSON", "{"], ["invalid UTF-8 JSON", Buffer.from([0xff])],
    ["null store", "null"], ["object store", "{}"], ["string store", '"hi"'],
    ["oversized collection", JSON.stringify([...Array(1000).fill(a), a])],
    ["oversized file", " ".repeat(2 * 1024 * 1024 + 1)],
  ];
  for (const [name, raw] of malformed) add(name, store(raw), [{ ...request(owner), ...failure }]);
  add("unsafe store mode", store(JSON.stringify([a]), { mode: 0o644 }), [{ ...request(owner), ...failure }]);
  add("symlinked store file", home => {
    resetMemory(home); mkdirSync(join(home, ".mso"), { recursive: true, mode: 0o700 });
    const target = join(home, ".mso/memory-target.json");
    writeFileSync(target, JSON.stringify([a]), { mode: 0o600 }); chmodSync(target, 0o600);
    symlinkSync(target, memoryFile(home));
  }, [{ ...request(owner), ...failure }]);
  add("directory at store path", home => {
    resetMemory(home); mkdirSync(memoryFile(home), { recursive: true, mode: 0o700 });
  }, [{ ...request(owner), ...failure }]);
  add("hardlinked store file", home => {
    resetMemory(home); const file = writeMemoryRaw(home, JSON.stringify([a]));
    linkSync(file, file + ".fixture");
  }, [{ ...request(owner), ...failure }]);
  const invalid = [
    ["row null", [null]], ["row array", [[]]], ["row string", ["x"]],
    ["missing id", [{ text: "x", createdAt: 1 }]], ["non string id", [{ id: 7, text: "x", createdAt: 1 }]],
    ["empty id suffix", [{ id: "mem_", text: "x", createdAt: 1 }]], ["slash id", [{ id: "mem_a/", text: "x", createdAt: 1 }]],
    ["long id", [{ id: "mem_" + "a".repeat(81), text: "x", createdAt: 1 }]],
    ["unicode id", [{ id: "mem_é", text: "x", createdAt: 1 }]],
    ["missing text", [{ id: "mem_a", createdAt: 1 }]], ["non string text", [{ id: "mem_a", text: 1, createdAt: 1 }]],
    ["long ascii text", [{ id: "mem_a", text: "a".repeat(501), createdAt: 1 }]],
    ["long emoji text", [{ id: "mem_a", text: "🧪".repeat(251), createdAt: 1 }]],
    ["long surrogate text", [{ id: "mem_a", text: "\ud800".repeat(501), createdAt: 1 }]],
    ["missing createdAt", [{ id: "mem_a", text: "x" }]], ["string createdAt", [{ id: "mem_a", text: "x", createdAt: "1" }]],
    ["null createdAt", [{ id: "mem_a", text: "x", createdAt: null }]],
    ["negative createdAt", [{ id: "mem_a", text: "x", createdAt: -1 }]],
    ["fractional createdAt", [{ id: "mem_a", text: "x", createdAt: 0.5 }]],
    ["unsafe createdAt", [{ id: "mem_a", text: "x", createdAt: 2 ** 53 }]],
  ];
  for (const [name, rows] of invalid) add(name, store(JSON.stringify(rows)), [{ ...request(owner), ...failure }]);
  return states;
}

export const UNPORTED = [
  [PATH, "POST", { ...owner, ...sameOrigin }], [PATH + "/", "POST", { ...owner, ...sameOrigin }],
  [PATH + "?x=1", "POST", { ...owner, ...sameOrigin }], [PATH, "DELETE", { ...owner, ...sameOrigin }],
  [PATH + "/", "DELETE", { ...owner, ...sameOrigin }], [PATH + "?id=mem_a", "DELETE", { ...owner, ...sameOrigin }],
  [PATH, "POST", owner], [PATH, "DELETE", owner], [PATH + "//", "GET", owner],
  [PATH + "/extra", "GET", owner], ["/api/memoryX", "GET", owner],
  ["/api/threads", "GET", owner], ["/api/threads", "POST", { ...owner, ...sameOrigin }],
  ["/api/threads", "PATCH", { ...owner, ...sameOrigin }], ["/api/threads", "DELETE", { ...owner, ...sameOrigin }],
  ["/api/threads/", "GET", owner],
];
