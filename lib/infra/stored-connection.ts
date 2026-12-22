import { IntegrationError, selectConnection, type ConnectionSelector, type IntegrationState } from "./identity";
import { CONVEX_LEGACY_PROVIDER_ID } from "./types";

/**
 * Select a row for a canonical provider id. A Convex row written before the provider
 * collapse may still live under the retired key, so look there instead of creating a
 * duplicate connection or reporting an existing one as missing.
 */
export function selectStoredConnection(state: IntegrationState, provider: string, selection: ConnectionSelector = {}) {
  try { return selectConnection(state, provider, selection); } catch (error) {
    if (provider !== "convex" || !(error instanceof IntegrationError) || error.code !== "connection_not_found") throw error;
    return selectConnection(state, CONVEX_LEGACY_PROVIDER_ID, selection);
  }
}
