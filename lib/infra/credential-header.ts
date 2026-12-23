const HEADER = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
// These describe or route the request itself, so a secret must never replace them.
const RESERVED = /^(host|connection|keep-alive|content-.*|transfer-encoding|te|trailer|upgrade|expect|cookie|origin|referer|user-agent|accept.*|via|forwarded|x-forwarded-.*|proxy-.*|sec-.*|mcp-.*)$/i;

export const isCredentialHeader = (name: string): boolean => HEADER.test(name) && !RESERVED.test(name);

/** `Authorization` carries a Bearer token unless another scheme is chosen. Any other header carries the bare key. */
export function credentialHeader(values: { headerName?: string; scheme?: string }, secret: string): Record<string, string> {
  const name = values.headerName || "Authorization";
  if (!isCredentialHeader(name)) throw new Error("That header name cannot carry a credential");
  const scheme = values.scheme || (name.toLowerCase() === "authorization" ? "Bearer" : "none");
  return { [name]: scheme === "none" ? secret : `${scheme} ${secret}` };
}

/** Removes a secret that a server echoes back. */
export function redactSecret(value: unknown, secret: string): unknown {
  if (typeof value === "string") return value.split(secret).join("[redacted]");
  if (Array.isArray(value)) return value.map((item) => redactSecret(item, secret));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [String(redactSecret(key, secret)), redactSecret(item, secret)]));
  return value;
}
