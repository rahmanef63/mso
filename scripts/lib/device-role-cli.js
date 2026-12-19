"use strict";

const { randomUUID } = require("node:crypto");
const DEVICE_ROLES = new Set(["viewer", "operator", "owner"]);
const SECRET_HASH_RE = /^[a-f0-9]{64}$/;

function stripControlChars(value) {
  const text = String(value ?? "");
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out += code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? " " : text[i];
  }
  return out.replace(/\s+/g, " ").trim();
}

function sanitizeDisplayLabel(value, fallback) {
  const clean = stripControlChars(value).replace(/^-+/, "").trim().slice(0, 80).trim();
  return clean || fallback;
}

// POSIX single-quote escaping: inside single quotes no expansion happens in sh/bash/zsh
// (not $(), not backticks, not $VAR, not !, not backslashes). Embedded single quotes
// close, emit an escaped quote, and reopen: ' -> '\''.
function posixSingleQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function formatSafeId(id, deviceIdRe) {
  return deviceIdRe.test(id) ? id : posixSingleQuote(stripControlChars(id));
}

function roleOf(entry) {
  if (!entry || typeof entry !== "object") return "viewer";
  if (entry.role === undefined) return "owner"; // legacy approved device
  return DEVICE_ROLES.has(entry.role) ? entry.role : "viewer";
}

function normalizeApproved(raw) {
  const approved = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  for (const entry of Object.values(approved)) {
    if (entry && typeof entry === "object") entry.role = roleOf(entry);
  }
  return approved;
}

function parseApprovalArgs(args) {
  const id = args[0];
  let role = "owner";
  const labelParts = [];
  for (let index = 1; index < args.length; index += 1) {
    if (args[index] === "--role") {
      role = args[index + 1] || "";
      index += 1;
    } else labelParts.push(args[index]);
  }
  return { id, role, label: labelParts.join(" ") || "seeded device" };
}

function approvedExitCode({ args, deviceIdRe, read }) {
  const id = args[1];
  if (!id || !deviceIdRe.test(id)) return 2;
  return read().approved[id] ? 0 : 1;
}

function setRoleResult({ args, deviceIdRe, withMutation, read, write }) {
  const id = args[1];
  const role = args[2];
  if (!id || !deviceIdRe.test(id) || !DEVICE_ROLES.has(role)) {
    return { code: 1, error: true, lines: ["usage: --set-role <deviceId> <viewer|operator|owner>"] };
  }
  const result = withMutation(() => {
    const store = read();
    const entry = store.approved[id];
    if (!entry) return null;
    const owners = Object.values(store.approved).filter((device) => roleOf(device) === "owner").length;
    if (roleOf(entry) === "owner" && role !== "owner" && owners <= 1) {
      throw new Error("at least one owner device must remain approved");
    }
    if (roleOf(entry) !== role) entry.roleRevision = randomUUID();
    entry.role = role;
    write(store);
    return { label: entry.label, role };
  });
  return result
    ? { code: 0, error: false, lines: [`updated ${id}  "${result.label}"  role=${result.role}`] }
    : { code: 1, error: true, lines: [`not approved: ${id}`] };
}

module.exports = {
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
};
