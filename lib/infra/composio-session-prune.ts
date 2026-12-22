import { createHash } from "node:crypto";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { composioSessionStorePath, readComposioSessions, storeKey, writeComposioSessions, type Store } from "./composio-session-store";
import { readIntegrationState } from "./connection-storage";
import { resolveSharedConnection, type IntegrationState } from "./identity";

/** Bind a cached session to the exact connection and credential revision. */
export function composioConnectionScope(uid: string, backingUid: string, revision: number): string {
  return createHash("sha256").update(JSON.stringify([uid, backingUid, revision])).digest("hex");
}

/**
 * A stored session can hold a copy of the API key, so it must not outlive the
 * credential revision it was opened with. Drops this instance's rows whose owner,
 * connection or revision is gone and reports whether anything changed.
 */
export function dropStaleComposioSessions(store: Store, state: IntegrationState): boolean {
  const live = new Set<string>();
  for (const [user, profile] of Object.entries(state.users)) {
    if (profile.uid.includes(":")) continue;
    const owner = storeKey(state.instanceId, profile.uid);
    live.add(owner);
    for (const row of Object.values(profile.connections.composio ?? {})) {
      if (row.source !== "direct") continue;
      const backing = resolveSharedConnection(state, user, row).connection;
      if (Object.keys(backing.values).length) live.add(`${owner}:${composioConnectionScope(row.uid, backing.uid, backing.revision)}`);
    }
  }
  const stale = Object.entries(store.sessions).filter(([key, row]) => row.instanceId === state.instanceId && !live.has(key));
  for (const [key] of stale) delete store.sessions[key];
  return stale.length > 0;
}

export async function pruneComposioSessions(): Promise<void> {
  if (!Object.keys((await readComposioSessions()).sessions).length) return;
  await withSecurityStoreLock(composioSessionStorePath(), async () => {
    const store = await readComposioSessions();
    if (dropStaleComposioSessions(store, await readIntegrationState())) await writeComposioSessions(store);
  });
}
