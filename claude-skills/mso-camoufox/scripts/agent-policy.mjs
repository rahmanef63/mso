// Limits, result shapes and input policy for the operator-owned local agent session.
export const LIMIT = { tabs: 4, queue: 16, ids: 512, controls: 32, text: 512, artifact: 8 * 1024 * 1024, artifacts: 4 };
export const SENSITIVE = "input[type=password],input[autocomplete*=password i],input[autocomplete=one-time-code i],input[autocomplete^=cc- i]";
const KEY = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const ok = (value = {}) => ({ ok: true, ...value });
export const fail = (error, outcome = "not_started") => ({ ok: false, error, outcome });
export const safe = (code) => Object.assign(new Error(code), { publicCode: code });
export const resourceUrl = (value) => { try { const u = new URL(value); u.hash = ""; return u.href; } catch { return null; } };

// Keep only plain page storage for approved origins. A cookie could be a sign-in, so none survive.
export function anonymousState(state, allowed) {
  const origins = Array.isArray(state?.origins) ? state.origins : [];
  return { cookies: [], origins: origins.filter((row) => allowed(row?.origin) && Array.isArray(row.localStorage)).map((row) => ({
    origin: row.origin,
    localStorage: row.localStorage.filter((item) => typeof item?.name === "string" && typeof item.value === "string")
      .slice(0, 64).map(({ name, value }) => ({ name, value })),
  })) };
}

export function policy(origins, controls) {
  if (!Array.isArray(origins) || !origins.length || origins.length > 16) throw safe("invalid_origins");
  const allow = new Set(origins.map((origin) => {
    const url = new URL(origin);
    const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
    if (url.origin !== origin || !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) {
      throw safe("invalid_origin");
    }
    return url.origin;
  }));
  const allowed = (value) => {
    try {
      const url = new URL(value);
      return !url.username && !url.password && allow.has(url.origin)
        && (url.protocol === "https:" || url.protocol === "http:");
    } catch { return false; }
  };
  const list = Object.entries(controls ?? {});
  if (list.length > LIMIT.controls) throw safe("too_many_controls");
  const specs = new Map(list.map(([key, spec]) => {
    const roles = { click: ["button", "link"], type: ["textbox"], download: ["link", "button"] };
    if (!KEY.test(key) || !spec || !roles[spec.action]?.includes(spec.role) ||
      typeof spec.name !== "string" || !spec.name.trim() || spec.name.length > 128) throw safe("invalid_control");
    const { downloadUrl, expectedSha256 } = spec;
    if ((downloadUrl !== undefined && (spec.action !== "download" || !allowed(downloadUrl))) ||
        (expectedSha256 !== undefined && (spec.action !== "download" || !/^[a-f0-9]{64}$/.test(expectedSha256)))) throw safe("invalid_download_control");
    return [key, Object.freeze({ role: spec.role, name: spec.name, action: spec.action, downloadUrl, expectedSha256 })];
  }));
  return { allowed, specs };
}

const fields = {
  open: ["url"], list: [], snapshot: ["tabId"],
  click: ["tabId","revision","target","id"], type: ["tabId","revision","target","id","text"],
  download: ["tabId","revision","target","id"], navigate: ["tabId","revision","url","id"],
  close: ["tabId","revision","id"],
};
export function validate(c, allowed) {
  if (!c || typeof c !== "object" || typeof c.op !== "string" || !Object.hasOwn(fields, c.op)) throw safe("unknown_operation");
  const names = fields[c.op];
  if (Object.keys(c).some((k) => k !== "op" && !names.includes(k)) ||
      names.some((k) => typeof c[k] !== "string")) throw safe("invalid_arguments");
  if ("url" in c && (c.url.length > 2048 || !allowed(c.url))) throw safe("outside_scope");
  if ("id" in c && !KEY.test(c.id)) throw safe("invalid_action_id");
  if ("target" in c && !KEY.test(c.target)) throw safe("invalid_target");
  if ("text" in c && c.text.length > LIMIT.text) throw safe("text_too_long");
}
