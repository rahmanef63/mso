import { clearGoogleRuntime, googleConnectionMetadata, validateGoogleRuntime } from "./google-native-state";
import type { IntegrationConnection, IntegrationState } from "./identity";
import { clearMcpRuntime, mcpConnectionMetadata, validateMcpRuntime } from "./mcp-oauth-state";

/** Tokens a sign-in left on a connection. Every copy, transfer or credential change drops them. */
export function clearRuntime(c: IntegrationConnection) { clearGoogleRuntime(c); clearMcpRuntime(c); }
export function validateRuntime(c: IntegrationConnection) { validateGoogleRuntime(c); validateMcpRuntime(c); }
export const runtimeMetadata = (state: IntegrationState, user: string, c: IntegrationConnection) => ({ ...googleConnectionMetadata(state, user, c), ...mcpConnectionMetadata(c) });
