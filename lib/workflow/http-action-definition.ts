import { createHash } from "node:crypto";
import { assertSafeUrl } from "@/lib/host/ssrf";
import { graphObject } from "./graph-schema";

/** One owner-approved outbound request. Everything here is fixed; a run supplies only the payload. */
export type HttpActionField = { type: "string" | "integer" | "number" | "boolean"; required?: boolean; maxLength?: number; enum?: string[] };
export type HttpActionDefinition = {
  id: string;
  origin: string;
  method: "POST" | "PUT" | "PATCH";
  path: string;
  header: string;
  scheme: "none" | "Bearer" | "Token";
  /** Name of a secret-marked workflow variable. Never its value. */
  secret: string;
  fields: Record<string, HttpActionField>;
};

const KEYS = ["id", "origin", "method", "path", "header", "scheme", "secret", "fields"];
const ID = /^[a-z][a-z0-9_-]{0,63}$/;
const FIELD = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const HEADER = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
// These describe or route the request itself, so a secret must never replace them.
const RESERVED_HEADER = /^(host|connection|keep-alive|content-.*|transfer-encoding|te|trailer|upgrade|expect|cookie|origin|referer|user-agent|accept.*|via|forwarded|x-forwarded-.*|proxy-.*|sec-.*)$/i;
export const HTTP_ACTION_MAX_PAYLOAD = 16 * 1024;

function onlyKeys(value: Record<string, unknown>, allowed: string[], label: string) {
  const extra = Object.keys(value).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new Error(`${label} does not accept "${extra.slice(0, 64)}"`);
}

function parseField(name: string, raw: unknown): HttpActionField {
  if (!FIELD.test(name) || ["constructor", "prototype"].includes(name)) throw new Error("http action field name is invalid");
  if (!graphObject(raw)) throw new Error(`http action field ${name} must be an object`);
  onlyKeys(raw, ["type", "required", "maxLength", "enum"], `http action field ${name}`);
  const { type, required, maxLength } = raw;
  if (type !== "string" && type !== "integer" && type !== "number" && type !== "boolean") throw new Error(`http action field ${name} needs type string, integer, number or boolean`);
  if (required !== undefined && typeof required !== "boolean") throw new Error(`http action field ${name} required must be true or false`);
  if (type !== "string" && (maxLength !== undefined || raw.enum !== undefined)) throw new Error(`http action field ${name}: maxLength and enum are for strings`);
  if (maxLength !== undefined && (!Number.isInteger(maxLength) || Number(maxLength) < 1 || Number(maxLength) > 8192)) throw new Error(`http action field ${name} maxLength must be 1-8192`);
  const choices = raw.enum;
  if (choices !== undefined && (!Array.isArray(choices) || !choices.length || choices.length > 64 || choices.some((item) => typeof item !== "string" || item.length > 256))) {
    throw new Error(`http action field ${name} enum must be 1-64 short strings`);
  }
  return {
    type,
    ...(required ? { required: true } : {}),
    ...(type === "string" ? { maxLength: Number(maxLength ?? 1024) } : {}),
    ...(choices ? { enum: [...choices] as string[] } : {}),
  };
}

export function httpActionUrl(action: Pick<HttpActionDefinition, "origin" | "path">): URL {
  // The provider guard has an opt-in for plain HTTP. A stored secret never travels that way.
  const url = assertSafeUrl(action.origin + action.path);
  if (url.protocol !== "https:") throw new Error("http action origin must use https");
  if (url.origin !== action.origin || url.pathname !== action.path || url.search) {
    throw new Error("http action needs an exact origin and a plain path, with no query or dot segments");
  }
  return url;
}

export function parseHttpAction(raw: unknown): HttpActionDefinition {
  if (!graphObject(raw)) throw new Error("http action must be an object");
  onlyKeys(raw, KEYS, "http action");
  const { id, origin, method, path, header, secret, fields } = raw, scheme = raw.scheme ?? "none";
  if (typeof id !== "string" || !ID.test(id)) throw new Error("http action id must be lowercase letters, digits, - or _");
  if (typeof origin !== "string" || typeof path !== "string" || !path.startsWith("/")) throw new Error("http action needs an origin and a path");
  if (method !== "POST" && method !== "PUT" && method !== "PATCH") throw new Error("http action method must be POST, PUT or PATCH");
  if (typeof header !== "string" || !HEADER.test(header) || RESERVED_HEADER.test(header)) throw new Error("http action header name is not allowed");
  if (scheme !== "none" && scheme !== "Bearer" && scheme !== "Token") throw new Error("http action scheme must be none, Bearer or Token");
  if (typeof secret !== "string" || !/^[A-Z][A-Z0-9_]{0,63}$/.test(secret)) throw new Error("http action secret must be the name of a workflow variable");
  if (!graphObject(fields) || Object.keys(fields).length > 32) throw new Error("http action fields must be an object with up to 32 fields");
  const action: HttpActionDefinition = {
    id, origin, method, path, header, scheme, secret,
    fields: Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, parseField(name, field)])),
  };
  httpActionUrl(action);
  return action;
}

/** What a grant covers. Any change to the definition gives a new revision, so the old grant stops matching. */
export function httpActionRevision(action: HttpActionDefinition): string {
  const fields = Object.entries(action.fields).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([name, field]) => [name, field.type, field.required === true, field.maxLength ?? null, field.enum ?? null]);
  const { id, origin, method, path, header, scheme, secret } = action;
  return createHash("sha256").update(JSON.stringify([id, origin, method, path, header, scheme, secret, fields])).digest("hex");
}

/** Returns the exact JSON body to send. Messages name fields only, never the values given. */
export function httpActionBody(action: HttpActionDefinition, payload: unknown): string {
  if (!graphObject(payload)) throw new Error("http action payload must be an object");
  onlyKeys(payload, Object.keys(action.fields), "http action payload");
  for (const [name, field] of Object.entries(action.fields)) {
    if (!Object.hasOwn(payload, name)) {
      if (field.required) throw new Error(`http action payload needs ${name}`);
      continue;
    }
    const value = payload[name];
    const valid = field.type === "string" ? typeof value === "string" && value.length <= (field.maxLength ?? 1024) && (!field.enum || field.enum.includes(value))
      : field.type === "boolean" ? typeof value === "boolean"
      : field.type === "integer" ? Number.isSafeInteger(value) : typeof value === "number" && Number.isFinite(value);
    if (!valid) throw new Error(`http action payload field ${name} does not match its definition`);
  }
  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body) > HTTP_ACTION_MAX_PAYLOAD) throw new Error("http action payload is too large");
  return body;
}
