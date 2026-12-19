// Web Fetch request and response types for MSO route handlers and proxy.ts.
// Bun runs these modules directly. There is no Next.js package.

export type CookieOption = {
  path?: string;
  domain?: string;
  maxAge?: number;
  expires?: Date;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "strict" | "lax" | "none" | "Strict" | "Lax" | "None" | boolean;
};

export type RequestCookie = { name: string; value: string };

const LOOPBACK_NORM = new Set(["127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

export class MsoURL extends URL {
  constructor(input: string | URL, base?: string | URL) {
    super(String(input), base ? String(base) : "http://localhost");
    if (LOOPBACK_NORM.has(this.hostname.toLowerCase())) {
      this.hostname = "localhost";
    }
  }
}

export class RequestCookies {
  private map = new Map<string, string[]>();
  constructor(headers: Headers) {
    const raw = headers.get("cookie") ?? "";
    for (const part of raw.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (!name) continue;
      let decoded = val;
      try { decoded = decodeURIComponent(val); } catch { /* keep raw */ }
      const list = this.map.get(name) ?? [];
      list.push(decoded);
      this.map.set(name, list);
    }
  }
  get(name: string): RequestCookie | undefined {
    const list = this.map.get(name);
    return list && list.length > 0 ? { name, value: list[0] } : undefined;
  }
  getAll(name?: string): RequestCookie[] {
    if (name !== undefined) {
      return (this.map.get(name) ?? []).map((value) => ({ name, value }));
    }
    const out: RequestCookie[] = [];
    for (const [k, vals] of this.map.entries()) {
      for (const value of vals) out.push({ name: k, value });
    }
    return out;
  }
  has(name: string): boolean {
    return (this.map.get(name)?.length ?? 0) > 0;
  }
  set(name: string, value: string): this {
    this.map.set(name, [value]);
    return this;
  }
  delete(name: string): boolean {
    return this.map.delete(name);
  }
}

function formatSetCookie(name: string, value: string, opts: CookieOption = {}): string {
  const parts = [`${name}=${value}`];
  parts.push(`Path=${opts.path ?? "/"}`);
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.expires) parts.push(`Expires=${opts.expires.toUTCString()}`);
  if (opts.domain) parts.push(`Domain=${opts.domain}`);
  if (opts.httpOnly) parts.push("HttpOnly");
  if (opts.secure) parts.push("Secure");
  if (opts.sameSite) {
    const s = typeof opts.sameSite === "string" ? opts.sameSite : "strict";
    parts.push(`SameSite=${s}`);
  }
  return parts.join("; ");
}

export class ResponseCookies {
  private jar = new Map<string, { value: string; options: CookieOption }>();
  private headers: Headers;
  constructor(headers: Headers) {
    this.headers = headers;
  }
  set(
    nameOrObj: string | ({ name: string; value: string } & CookieOption),
    value = "",
    options: CookieOption = {},
  ): this {
    const name = typeof nameOrObj === "string" ? nameOrObj : nameOrObj.name;
    const val = typeof nameOrObj === "string" ? value : nameOrObj.value;
    const opts = typeof nameOrObj === "string" ? options : nameOrObj;
    this.jar.set(name, { value: val, options: opts });
    this.syncHeaders();
    return this;
  }
  private syncHeaders(): void {
    this.headers.delete("set-cookie");
    for (const [name, { value, options }] of this.jar.entries()) {
      this.headers.append("set-cookie", formatSetCookie(name, value, options));
    }
  }
}

export class MsoRequest extends Request {
  readonly msoUrl: MsoURL;
  readonly cookies: RequestCookies;
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    const urlStr = typeof input === "string" || input instanceof URL ? String(input) : input.url;
    super(input, init);
    this.msoUrl = new MsoURL(urlStr);
    this.cookies = new RequestCookies(this.headers);
  }
}

type ProxyInit = ResponseInit & { request?: { headers?: Headers } };

function applyProxyRequestHeaders(resHeaders: Headers, init?: ProxyInit): void {
  const reqHeaders = init?.request?.headers;
  if (!reqHeaders) return;
  const keys: string[] = [];
  reqHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    keys.push(lower);
    resHeaders.set(`x-mso-request-${lower}`, value);
  });
  if (keys.length > 0) {
    resHeaders.set("x-mso-override-headers", keys.join(","));
  }
}

export function applyMiddlewareOverrides(reqHeaders: Headers, proxyRes: Response): Headers {
  const nextHeaders = new Headers(reqHeaders);
  const overrideList = proxyRes.headers.get("x-mso-override-headers");
  if (!overrideList) return nextHeaders;
  const allowed = new Set(overrideList.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  for (const key of Array.from(nextHeaders.keys())) {
    if (!allowed.has(key.toLowerCase())) nextHeaders.delete(key);
  }
  for (const key of allowed) {
    const val = proxyRes.headers.get(`x-mso-request-${key}`);
    if (val !== null) nextHeaders.set(key, val);
  }
  return nextHeaders;
}

export class MsoResponse<_Body = unknown> extends Response {
  readonly cookies: ResponseCookies;
  constructor(body?: BodyInit | null, init?: ResponseInit) {
    super(body, init);
    this.cookies = new ResponseCookies(this.headers);
  }
  static json<JsonBody>(data: JsonBody, init?: ResponseInit): MsoResponse<JsonBody> {
    const headers = new Headers(init?.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return new MsoResponse<JsonBody>(JSON.stringify(data), { ...init, headers });
  }
  static redirect(url: string | MsoURL | URL, init?: number | ResponseInit): MsoResponse {
    const status = typeof init === "number" ? init : (init?.status ?? 307);
    const headers = new Headers(typeof init === "object" ? init?.headers : undefined);
    headers.set("location", String(url));
    return new MsoResponse(null, { ...(typeof init === "object" ? init : {}), status, headers });
  }
  static rewrite(destination: string | MsoURL | URL, init?: ProxyInit): MsoResponse {
    const headers = new Headers(init?.headers);
    headers.set("x-mso-rewrite", String(destination));
    applyProxyRequestHeaders(headers, init);
    return new MsoResponse(null, { ...init, headers });
  }
  static next(init?: ProxyInit): MsoResponse {
    const headers = new Headers(init?.headers);
    headers.set("x-mso-next", "1");
    applyProxyRequestHeaders(headers, init);
    return new MsoResponse(null, { ...init, headers });
  }
}

export function parseRelativeURL(url: string, base: string): { url: string; isRelative: boolean } {
  const u = new URL(url, base);
  const b = new URL(base);
  if (u.origin === b.origin) {
    return { url: `${u.pathname}${u.search}${u.hash}`, isRelative: true };
  }
  return { url: u.toString(), isRelative: false };
}
