// Native Google connections (Search Console, Analytics): the parts of the connection
// snapshot and catalog that the Google panel reads. Pure validators with no imports,
// so the snapshot and catalog validators can both use them without an import cycle.
//
// Replaces the data handling of the compressed lib/infra/google-connection-ui.ts.

export const GOOGLE_APP_PROVIDER = "google-oauth-app";
const GOOGLE_DATA_PROVIDERS = new Set(["google-search-console", "google-analytics"]);

/** Providers whose consent runs through MSO's own Google OAuth flow. */
export function isGoogleDataProvider(id: string): boolean {
  return GOOGLE_DATA_PROVIDERS.has(id);
}

/** What the server says about one Google connection. Never a token or a secret. */
export type IntegrationGoogleInfo = {
  appConnection: string | null;
  requiredScope: string | null;
  accountEmail: string | null;
};

export type IntegrationGoogleOperation = { name: string; description: string };

/** Catalog facts for a Google provider: the redirect to register and the read-only operations. */
export type IntegrationGoogleCatalog = {
  callbackUrl: string | null;
  operations: IntegrationGoogleOperation[];
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Lenient on purpose: a malformed block drops to `undefined` rather than failing the whole snapshot. */
export function readGoogleInfo(raw: unknown): IntegrationGoogleInfo | undefined {
  if (!isRecord(raw)) return undefined;
  const account = isRecord(raw.account) ? text(raw.account.email) : null;
  return { appConnection: text(raw.appConnection), requiredScope: text(raw.requiredScope), accountEmail: account };
}

export function readGoogleCatalog(raw: Record<string, unknown>): IntegrationGoogleCatalog | undefined {
  if (raw.nativeGoogle !== true) return undefined;
  const callback = text(raw.callbackUrl);
  const operations = Array.isArray(raw.operations)
    ? raw.operations.flatMap((op) => {
        if (!isRecord(op) || !text(op.name)) return [];
        return [{ name: String(op.name), description: text(op.description) ?? "" }];
      }).slice(0, 40)
    : [];
  return { callbackUrl: callback && callback.startsWith("https://") ? callback : null, operations };
}

/**
 * The consent page must be Google's own. Anything else is refused, so a tampered
 * response can never send the owner to a look-alike sign-in page.
 */
export function googleConsentUrl(raw: unknown): string | null {
  const value = text(raw);
  if (!value) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.origin !== "https://accounts.google.com" || url.pathname !== "/o/oauth2/v2/auth" || url.username || url.password) {
    return null;
  }
  return url.href;
}
