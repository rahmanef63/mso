// Synthetic sessions, password files and reply normalization for the Camoufox
// session differential check. No real credential or store is used.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { connect } from "node:net";
import { SECRET, device, session } from "./rust-port-shadow.mjs";

export const PATH = "/api/v1/camoufox/session";
export const MARKER = "camoufox_session";
export const FIELDS = ["allow", "cache-control", "cdn-cache-control", "cloudflare-cdn-cache-control", "content-type",
  "permissions-policy", "referrer-policy", "set-cookie", "strict-transport-security", "x-content-type-options", "x-robots-tag"];

const ISSUED_AT = 1_700_000_000_000;
const EXPIRES_AT = Date.now() + 3_600_000;

export function sessionWith(id, overrides = {}, secret = SECRET) {
  const fields = {
    issued_at: ISSUED_AT,
    expires_at: EXPIRES_AT,
    device_id: device(id),
    cookie_scope: "host",
    cookie_epoch: "fixture-epoch-0000",
    ...overrides,
  };
  return { headers: { Cookie: "__Host-session=" + session(fields, secret) }, parent: fields };
}

export const OWNER = sessionWith(1);
export const OPERATOR = sessionWith(2);
export const VIEWER = sessionWith(3);
export const REVOKED = sessionWith(4);
export const OWNER_PARENT = OWNER.parent;
export const OPERATOR_PARENT = OPERATOR.parent;
export const owner = OWNER.headers;
export const operator = OPERATOR.headers;
export const viewer = VIEWER.headers;

const plain = (token) => ({ Cookie: "session=" + token });
const signedWith = (fields) => ({ Cookie: "__Host-session=" + session(fields) });

export const legacyOwner = { headers: plain(session(OWNER_PARENT)), parent: OWNER_PARENT };
export const badSignature = { Cookie: "session=bad.signature" };
export const forgedSignature = { Cookie: "session=" + session(OWNER_PARENT, SECRET + "-other") };
export const invalidThenOwner = { Cookie: `__Host-session=bad.signature; session=${session(OWNER_PARENT)}` };
export const validThenBad = { Cookie: `__Host-session=${session(OWNER_PARENT)}; session=bad.signature` };
export const ephemeralViewer = {
  Cookie: "session=" + session({
    issued_at: Date.now() - 1000,
    expires_at: Date.now() + 60_000,
    ephemeral_viewer: true,
    device_id: "ephemeral-viewer-" + "a".repeat(32),
  }),
};
export const forgedHeader = { "X-MSO-Native-Authorized": PATH };
export const bearerOnly = { Authorization: "Bearer " + session(OWNER_PARENT) };
export const alternateHost = { ...OWNER.headers, Host: "other.test" };
export const viewerHost = { ...OWNER.headers, Host: "camoufox.example.com" };
export const crossSite = { "Sec-Fetch-Site": "cross-site" };
export const sameOrigin = { "Sec-Fetch-Site": "same-origin" };
export const originMatch = { Origin: "https://mso.example.com:443" };
export const originOther = { Origin: "https://elsewhere.test" };

function verifyTicket(ticket, secret, parent, now) {
  assert.match(ticket, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, "ticket shape");
  const [encoded, signature] = ticket.split(".");
  const key = "camoufox-viewer-ticket:" + secret;
  assert.equal(signature, createHmac("sha256", key).update(encoded).digest("base64url"), "ticket signature");
  const raw = Buffer.from(encoded, "base64url").toString("utf8");
  const claims = JSON.parse(raw);
  assert.deepEqual(
    Object.keys(claims),
    ["issued_at", "expires_at", "parent_expires_at", "device_id", "cookie_scope", "cookie_epoch"],
    "ticket claim key order",
  );
  assert.equal(raw, JSON.stringify(claims), "ticket claim JSON formatting");
  const parentExpiry = parent.parent_expires_at ?? parent.expires_at;
  assert.equal(claims.issued_at, parent.issued_at, "ticket issued_at");
  assert.equal(claims.parent_expires_at, parentExpiry, "ticket parent_expires_at");
  assert.equal(claims.device_id, parent.device_id, "ticket device_id");
  assert.equal(claims.cookie_scope, "camoufox-viewer");
  assert.equal(claims.cookie_epoch, "camoufox-viewer-v1");
  assert.ok(Number.isFinite(claims.expires_at), "ticket expires_at finite");
  assert.ok(claims.expires_at <= parentExpiry, "ticket expiry exceeds parent");
  const lower = Math.min(parentExpiry, now - 10_000 + 60_000);
  const upper = Math.min(parentExpiry, now + 10_000 + 60_000);
  assert.ok(
    claims.expires_at >= lower && claims.expires_at <= upper,
    `ticket expiry window: ${claims.expires_at} not in [${lower}, ${upper}]`,
  );
  return raw.replace(
    /("expires_at":)(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/,
    (_, key) => key + "0",
  );
}

/** Compare the wire reply after verifying and normalizing the dynamic ticket. */
export function wire(reply, { secret = SECRET, parent = null, now = Date.now() } = {}) {
  const headers = Object.fromEntries(FIELDS.map((name) => [name, reply.headers[name] ?? null]));
  let body = reply.body;
  if (body) {
    let parsed;
    try { parsed = JSON.parse(body); } catch { parsed = undefined; }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const keys = Object.keys(parsed);
      if (typeof parsed.viewerTicket === "string") {
        assert.ok(parent, "expected parent session for ticket response");
        const canonical = verifyTicket(parsed.viewerTicket, secret, parent, now);
        assert.ok(keys.includes("viewerPathPrefix"));
        if (Object.hasOwn(parsed, "hasPassword")) {
          assert.deepEqual(keys, ["hasPassword", "viewerOrigin", "viewerTicket", "viewerPathPrefix"]);
        } else if (parsed.password === null) {
          assert.deepEqual(keys, ["password", "viewerOrigin", "viewerTicket", "viewerPathPrefix", "reason"]);
          assert.equal(parsed.reason, "no_password_file");
        } else {
          assert.deepEqual(keys, ["password", "viewerOrigin", "viewerTicket", "viewerPathPrefix"]);
        }
        const quotedTicket = JSON.stringify(parsed.viewerTicket);
        assert.ok(body.includes(quotedTicket), "ticket text appears in raw body");
        body = body.replace(quotedTicket, JSON.stringify("[verified-ticket:" + canonical + "]"));
      } else if (Object.hasOwn(parsed, "error")) {
        assert.deepEqual(keys, ["error"]);
      }
    }
  }
  return JSON.stringify([reply.status, body, headers]);
}

export const request = (headers, {
  target = PATH, method = "GET", kind = "native", parent = null, secret = SECRET, rawLines = null,
} = {}) => ({ headers, target, method, kind, parent, secret, rawLines });

export function sendRaw(port, target, lines, method = "GET") {
  return new Promise((resolve, reject) => {
    const wireLines = ["Host: mso.example.com", "Connection: close", ...lines];
    const head = `${method} ${target} HTTP/1.1\r\n${wireLines.join("\r\n")}\r\n\r\n`;
    const socket = connect(port, "127.0.0.1", () => socket.write(Buffer.from(head, "latin1")));
    const chunks = [];
    socket.setTimeout(8000, () => socket.destroy(new Error(`timeout raw: ${method} ${target}`)));
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.once("error", reject);
    socket.once("end", () => {
      const raw = Buffer.concat(chunks);
      const sep = raw.indexOf("\r\n\r\n");
      const [statusLine, ...rest] = raw.subarray(0, sep).toString("latin1").split("\r\n");
      const headers = {};
      for (const line of rest) {
        const idx = line.indexOf(":");
        if (idx > 0) headers[line.slice(0, idx).toLowerCase()] = line.slice(idx + 1).trim();
      }
      let bodyBuf = raw.subarray(sep + 4);
      if ((headers["transfer-encoding"] ?? "").toLowerCase().includes("chunked")) {
        const parts = [];
        for (let at = 0; at < bodyBuf.length; ) {
          const nl = bodyBuf.indexOf("\r\n", at);
          const len = parseInt(bodyBuf.subarray(at, nl).toString("ascii"), 16);
          if (!len) break;
          parts.push(bodyBuf.subarray(nl + 2, nl + 2 + len));
          at = nl + 2 + len + 2;
        }
        bodyBuf = Buffer.concat(parts);
      }
      resolve({ status: Number(statusLine.split(" ")[1]), headers, body: bodyBuf.toString("utf8") });
    });
  });
}

export function ownerRequest(target = PATH, method = "GET", kind = "native", extra = {}) {
  return request({ ...OWNER.headers, ...extra }, { target, method, kind, parent: OWNER.parent });
}
