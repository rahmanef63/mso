#!/usr/bin/env node
// Seed/list/revoke trusted login devices (flat JSON, no Convex).
// Usage: approve-device.js <deviceId> [label] [--role ...] | --list | --revoke <id>
// Store = ~/.mso/auth-devices.json unless OS_DEVICE_STORE overrides it; this must
// match the path used by the running MSO service.

const { expandOwnerStorePath } = require("../lib/owner-store-path.js");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { randomUUID } = require("crypto");
const { spawnSync } = require("child_process");
const {
  approvedExitCode,
  DEVICE_ROLES,
  formatSafeId,
  normalizeApproved,
  parseApprovalArgs,
  posixSingleQuote,
  roleOf,
  sanitizeDisplayLabel,
  SECRET_HASH_RE,
  setRoleResult,
  stripControlChars,
} = require("./lib/device-role-cli");

const STORE =
  expandOwnerStorePath(process.env.OS_DEVICE_STORE || path.join(os.homedir(), ".mso", "auth-devices.json"));
const DEVICE_ID_RE = /^[a-f0-9-]{16,128}$/i;
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

function read() {
  try {
    const p = JSON.parse(fs.readFileSync(STORE, "utf8"));
    // Mirrors lib/auth/device-store-io.ts: a wrong shape is damage, not an empty store.
    if (!isRecord(p) || [p.approved, p.pending].some((map) => map !== undefined && !isRecord(map))) {
      throw new Error(`device store is corrupt; repair it or move it aside, then approve again: ${STORE}`);
    }
    const approved = normalizeApproved(p.approved);
    return {
      approved,
      pending: p.pending || {},
      ...(p.sessionPolicy && typeof p.sessionPolicy === "object" && !Array.isArray(p.sessionPolicy)
        ? { sessionPolicy: p.sessionPolicy }
        : {}),
    };
  } catch (error) {
    if (error && error.code === "ENOENT") return { approved: {}, pending: {} };
    throw error;
  }
}
function write(store) {
  fs.mkdirSync(path.dirname(STORE), { recursive: true, mode: 0o700 });
  const tmp = `${STORE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, STORE);
}

// Serialize the full read-modify-write shared with the web process; lock-owner
// metadata lets a crashed writer be recovered without losing a revocation.
const { acquireLock, releaseLock, LOCK } = require("./lib/device-cli-lock").deviceMutationLock(STORE);

function withMutation(fn) {
  const held = acquireLock();
  try { return fn(); }
  finally { releaseLock(LOCK, held); }
}
const ts = (t) => (t ? new Date(t).toISOString() : "—");

// Two ways to act on a device: copy the bare id (compose your own command), or
// copy the whole line below it and paste it. POSIX single-quoting prevents shell
// command substitution ($(...) / backticks) even if a stale store holds an unsafe label.
const safeId = (id) => formatSafeId(id, DEVICE_ID_RE);
const approveCmd = (id, label) =>
  `    mso device approve ${safeId(id)} ${posixSingleQuote(sanitizeDisplayLabel(label, "my device"))} --role viewer`;
const revokeCmd = (id) => `    mso device revoke ${safeId(id)}`;

// A live VNC WebSocket has already passed its session check, so changing the
// allowlist alone cannot evict it. The local CLI applies the same kill switch as
// the authenticated API. The binary override supports hermetic tests and unusual
// systemctl locations; the caller is already the host owner.
function terminateCamoufoxSessions() {
  const systemctl = process.env.MSO_SYSTEMCTL_BIN || "systemctl";
  const result = spawnSync(systemctl, ["--user", "stop", "camoufox-vnc.service"], {
    encoding: "utf8",
    timeout: 30000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`device was revoked, but Camoufox session teardown failed (rc ${result.status}): ${(result.stderr || "").trim().slice(0, 160)}`);
  }
}

const listApproved = (ap) => {
  if (!ap.length) return void console.log("  (none)");
  for (const [id, d] of ap) {
    console.log(`  ${safeId(id)}  "${sanitizeDisplayLabel(d.label, "approved device")}"  role=${roleOf(d)} approved=${ts(d.approvedAt)} lastSeen=${ts(d.lastSeen)}`);
    console.log(revokeCmd(id));
  }
};
const listPending = (pd) => {
  if (!pd.length) return void console.log("  (none)");
  for (const [id, d] of pd) {
    console.log(`  ${safeId(id)}  "${sanitizeDisplayLabel(d.label, "unknown device")}"  ip=${stripControlChars(d.ip || "unknown")} attempts=${d.attempts} last=${ts(d.lastSeen)}`);
    console.log(approveCmd(id, d.label));
  }
};

const args = process.argv.slice(2);

if (args[0] === "--list") {
  const s = read();
  console.log(`store: ${STORE}\n\nAPPROVED:`);
  listApproved(Object.entries(s.approved));
  console.log("\nPENDING (typed correct password, awaiting approval):");
  listPending(Object.entries(s.pending));
  process.exit(0);
}

if (args[0] === "--pending") {
  const s = read();
  console.log(`store: ${STORE}\n\nPENDING (typed correct password, awaiting approval):`);
  listPending(Object.entries(s.pending));
  process.exit(0);
}

// Exact approval probe for onboard/doctor; --list also contains PENDING ids.
if (args[0] === "--is-approved") process.exit(approvedExitCode({ args, deviceIdRe: DEVICE_ID_RE, read }));

if (args[0] === "--set-role") {
  const result = setRoleResult({ args, deviceIdRe: DEVICE_ID_RE, withMutation, read, write });
  for (const line of result.lines) (result.error ? console.error : console.log)(line);
  process.exit(result.code);
}

if (args[0] === "--revoke-all") {
  // Locks every browser out at once. Recoverable — approving is a local file
  // write that needs no session — but the confirmation is not optional, because
  // this is one keystroke away from `--revoke <id>`.
  const s = read();
  const ids = Object.keys(s.approved);
  if (!ids.length) { console.log("nothing to revoke — no approved devices"); process.exit(0); }
  const confirm = args[1];
  if (confirm !== "--yes" && confirm !== "-y") {
    console.error(`refusing: this revokes ALL ${ids.length} approved devices and signs every browser out.`);
    // Naming what they actually typed: "-yes" and "--yes" are one character apart
    // and a bare "re-run with --yes" leaves them re-reading their own line.
    if (confirm) console.error(`(you passed "${confirm}" — the flag is --yes or -y)`);
    console.error("re-run with --yes if that is what you want. Re-approve later with:");
    console.error("  mso device approve <deviceId> \"label\"");
    process.exit(1);
  }
  const revokedIds = withMutation(() => {
    const current = read();
    const currentIds = Object.keys(current.approved);
    current.approved = {};
    write(current);
    return currentIds;
  });
  terminateCamoufoxSessions();
  console.log(`revoked ${revokedIds.length} device(s):`);
  for (const id of revokedIds) console.log(`  ${id}`);
  console.log("\nno device can sign in until you approve one again.");
  process.exit(0);
}

if (args[0] === "--revoke") {
  const id = args[1];
  if (!id) { console.error("usage: --revoke <deviceId>"); process.exit(1); }
  const result = withMutation(() => {
    const s = read();
    if (!s.approved[id]) return null;
    const label = s.approved[id].label;
    delete s.approved[id];
    write(s);
    return { label, left: Object.keys(s.approved).length };
  });
  if (!result) {
    console.error(`not approved: ${id}`);
    if (id === "all") console.error("to revoke every device: mso device revoke all --yes");
    process.exit(1);
  }
  const { label, left } = result;
  terminateCamoufoxSessions();
  // Say what is left, so the obvious follow-up (`device list`) isn't needed — and
  // so revoking your last device is impossible to do without noticing.
  console.log(`revoked ${id}  "${label}"`);
  console.log(left ? `${left} device(s) still approved.` : "NO devices approved now — nothing can sign in until you approve one.");
  process.exit(0);
}

const { id, label, role } = parseApprovalArgs(args);
if (!id || !DEVICE_ID_RE.test(id) || !DEVICE_ROLES.has(role)) {
  console.error("usage: approve-device.js <deviceId> [label] [--role viewer|operator|owner] | --list | --set-role <id> <role> | --revoke <id>");
  console.error("deviceId must be 16-128 hex/uuid chars; role must be viewer, operator, or owner");
  process.exit(1);
}
const result = withMutation(() => {
  const store = read(), existing = store.approved[id];
  if (existing && roleOf(existing) !== role) throw new Error(`device is already approved as role=${roleOf(existing)}; use --set-role to change privileges`);
  if (existing) return { entry: existing, already: true };
  const pending = store.pending[id];
  const rawLabel = label !== "seeded device" ? label : (pending && pending.label) || label;
  store.approved[id] = {
    label: sanitizeDisplayLabel(rawLabel, "seeded device"),
    approvedAt: Date.now(),
    roleRevision: randomUUID(),
    role,
    ...(pending && typeof pending.secretHash === "string" && SECRET_HASH_RE.test(pending.secretHash)
      ? { secretHash: pending.secretHash }
      : {}),
  };
  delete store.pending[id]; write(store);
  return { entry: store.approved[id], already: false };
});
console.log(`${result.already ? "already approved" : "approved"} ${id}  "${result.entry.label}"  role=${result.entry.role}`);
if (!result.already) console.log("-> that device can now sign in with the password.");
