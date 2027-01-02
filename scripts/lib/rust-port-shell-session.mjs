// Normalize dynamic ticket timestamps and verify shell-app ticket signatures.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

const FIELDS = ["content-type", "cache-control", "cdn-cache-control", "cloudflare-cdn-cache-control",
  "referrer-policy", "x-content-type-options", "strict-transport-security", "x-robots-tag",
  "permissions-policy", "content-security-policy", "x-frame-options", "allow", "location", "set-cookie"];

function decode(ticket, app, secret, now) {
  assert.match(ticket, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, "ticket shape");
  const [encoded, signature] = ticket.split(".");
  const key = `shell-app:${app.id}:${app.origin}:ticket:${secret}`;
  assert.equal(signature, createHmac("sha256", key).update(encoded).digest("base64url"), "ticket signature");
  const raw = Buffer.from(encoded, "base64url").toString("utf8");
  const claims = JSON.parse(raw);
  assert.ok(Number.isFinite(claims.expires_at) && Number.isFinite(claims.parent_expires_at));
  assert.ok(claims.expires_at <= claims.parent_expires_at, "ticket expiry exceeds parent");
  assert.ok(claims.expires_at <= now + 75_000 && claims.expires_at >= now - 5_000, "ticket expiry window");
  assert.equal(typeof claims.device_id, "string");
  assert.equal(claims.cookie_scope, "host");
  return raw.replace(/"expires_at":-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, '"expires_at":0');
}

export function wire(reply, app, secret, now) {
  const headers = Object.fromEntries(FIELDS.map(name => [name, reply.headers[name] ?? null]));
  let body = reply.body;
  if (reply.status === 200 && body) {
    const value = JSON.parse(body);
    if (value && typeof value.ticket === "string") {
      assert.ok(app, "expected app for ticket response");
      assert.deepEqual(Object.keys(value), ["origin", "ticket"]);
      assert.equal(value.origin, app.origin);
      body = JSON.stringify({ origin: value.origin, ticket: decode(value.ticket, app, secret, now) });
    }
  }
  if (reply.status === 302) {
    assert.ok(app, "expected app for redirect");
    const prefix = `${app.origin}${app.start}#app_ticket=`;
    assert.ok(headers.location?.startsWith(prefix), "redirect prefix " + headers.location);
    headers.location = prefix + decode(headers.location.slice(prefix.length), app, secret, now);
  }
  return JSON.stringify([reply.status, body, headers]);
}

export function expectedApp(id, origin, startPath) {
  const root = new URL(origin).origin;
  return { id, origin: root, start: new URL(startPath, root).pathname };
}
