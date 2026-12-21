import { GOOGLE_APP_PROVIDER, isGoogleProvider } from "./google-native-config";
import { IntegrationError, type IntegrationState } from "./identity";

/** Every reason a connection may not be deleted yet, shared by both deletion paths. */
export function assertNoConnectionDependents(state: IntegrationState, user: string, provider: string, connection: string) {
  const own = Object.values(state.users[user].connections).flatMap((rows) => Object.values(rows));
  if (provider === GOOGLE_APP_PROVIDER && own.some((row) => isGoogleProvider(row.provider) && row.values.appConnection === connection)) throw new IntegrationError("google_app_has_connections", 409);
  const all = Object.values(state.users).flatMap((profile) => Object.values(profile.connections).flatMap((rows) => Object.values(rows)));
  if (all.some((row) => row.provider === provider && row.sharedFrom?.user === user && row.sharedFrom.connection === connection)) throw new IntegrationError("connection_has_shared_dependents", 409);
  if (state.bindings.some((binding) => binding.user === user && binding.connections[provider] === connection)) throw new IntegrationError("connection_has_folder_binding", 409);
  if (provider === "composio" && own.some((row) => row.source === "composio" && row.external?.brokerConnection === connection)) throw new IntegrationError("broker_has_linked_connections", 409);
}
