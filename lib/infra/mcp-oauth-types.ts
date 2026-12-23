import type { GoogleActor } from "./google-native-types";

/** Server-only sign-in state on one MCP connection. Never in metadata, tool results or a transfer bundle. */
export type McpGrant = {
  id: string;
  endpoint: string; issuer: string; tokenEndpoint: string; clientId: string; scope: string;
  accessToken: string; refreshToken: string | null; expiresAt: number | null;
  state: "connected" | "reauthorization-required"; updatedAt: number;
};
export type McpPending = {
  stateHash: string; bindingHash: string; verifier: string; expiresAt: number;
  connectionUid: string; connectionRevision: number;
  endpoint: string; issuer: string; tokenEndpoint: string; clientId: string; redirectUri: string; issRequired: boolean;
  actor: GoogleActor;
};
