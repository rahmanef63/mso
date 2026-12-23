import { isCredentialHeader } from "./credential-header";
import { IntegrationError } from "./identity";

export const CUSTOM_API_PROVIDER = "custom-api";
export const CUSTOM_API_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const SCHEMES = ["Bearer", "Token", "none"];

/** The methods this connection's owner allows. GET alone unless they say otherwise. */
export function customApiMethods(raw?: string): string[] {
  if (!raw?.trim()) return ["GET"];
  const methods = [...new Set(raw.split(",").map((item) => item.trim().toUpperCase()))];
  if (methods.some((item) => !CUSTOM_API_METHODS.includes(item))) throw new Error("Allowed methods must be GET, POST, PUT, PATCH or DELETE, separated by commas");
  return methods;
}

export function normalizeCustomApi(out: Record<string, string>): void {
  if (out.baseUrl) {
    let url: URL;
    try { url = new URL(out.baseUrl); } catch { throw new Error("Base URL must be an absolute HTTPS URL"); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Base URL must use HTTPS without credentials, query or fragment");
    out.baseUrl = url.href.replace(/\/+$/, "");
  }
  if (out.apiKey && (out.apiKey.length < 8 || /[^\x21-\x7e]/.test(out.apiKey))) throw new Error("API key must be a single-line value of at least 8 characters");
  if (out.headerName && !isCredentialHeader(out.headerName)) throw new Error("That header name cannot carry a credential");
  if (out.scheme) {
    const scheme = SCHEMES.find((item) => item.toLowerCase() === out.scheme.toLowerCase());
    if (!scheme) throw new Error("Scheme must be Bearer, Token or none");
    out.scheme = scheme;
  }
  if (out.allowedMethods) out.allowedMethods = customApiMethods(out.allowedMethods).join(",");
  if (out.testPath) customApiUrl("https://api.example.com", out.testPath);
}

/** Stays on the saved origin and below the saved base path, whatever the caller sends. */
export function customApiUrl(baseUrl: string, path: unknown, query?: unknown): URL {
  const invalid = () => new IntegrationError("invalid_api_path");
  if (typeof path !== "string" || path.length > 2048 || !path.startsWith("/") || path.startsWith("//") || /[\\?#\s\x00-\x1f\x7f]|%2f|%5c|%2e/i.test(path) || /(^|\/)\.{1,2}(\/|$)/.test(path)) throw invalid();
  const base = new URL(baseUrl), url = new URL(baseUrl.replace(/\/+$/, "") + path);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/+$/, "") + "/")) throw invalid();
  if (query !== undefined) {
    if (!query || typeof query !== "object" || Array.isArray(query) || Object.keys(query).length > 64) throw new IntegrationError("invalid_api_query");
    for (const [key, value] of Object.entries(query)) {
      if (!["string", "number", "boolean"].includes(typeof value) || String(value).length > 2048) throw new IntegrationError("invalid_api_query");
      url.searchParams.append(key, String(value));
    }
  }
  return url;
}
