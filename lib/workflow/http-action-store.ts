import path from "node:path";
import { agentSessionsDir } from "@/lib/agent/session-paths";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { workflowGraphOwner } from "./graph-store";
import { httpActionRevision, parseHttpAction, type HttpActionDefinition } from "./http-action-definition";
import { readWorkflowJson, writeWorkflowFile } from "./private-file";
import { workflowActionSecret } from "./variables";

type Grant = { revision: string; at: string };
type Row = { definition: HttpActionDefinition; grant: Grant | null; updatedAt: string };
type Store = { version: 1; owner: string; actions: Record<string, Row> };
const MAX_BYTES = 512 * 1024, MAX_ACTIONS = 32;

function file(owner: string) {
  if (!/^[a-f0-9]{64}$/.test(owner)) throw new Error("invalid http action owner");
  return path.join(agentSessionsDir(), ".workflow-http-actions", owner, "actions.json");
}

async function read(owner: string): Promise<Store> {
  try {
    const store = await readWorkflowJson(file(owner), MAX_BYTES, "http action store") as Store;
    if (store.version !== 1 || store.owner !== owner || !store.actions || typeof store.actions !== "object") throw new Error("invalid http action store");
    return store;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, owner, actions: {} };
    throw error;
  }
}

function change<T>(principal: string, apply: (store: Store) => T | Promise<T>): Promise<T> {
  const owner = workflowGraphOwner(principal);
  return withSecurityStoreLock(file(owner), async () => {
    const store = await read(owner), result = await apply(store), body = JSON.stringify(store);
    if (Buffer.byteLength(body) > MAX_BYTES) throw new Error("http action store too large");
    await writeWorkflowFile(file(owner), body);
    return result;
  });
}

function find(store: Store, id: string): Row {
  if (!Object.hasOwn(store.actions, id)) throw new Error("http action not found");
  return store.actions[id]!;
}

function view(row: Row) {
  const revision = httpActionRevision(row.definition);
  return { ...structuredClone(row.definition), revision, authorized: row.grant?.revision === revision, ...(row.grant ? { authorizedAt: row.grant.at } : {}), updatedAt: row.updatedAt };
}

export async function listHttpActions(principal: string) {
  const store = await read(workflowGraphOwner(principal));
  return Object.values(store.actions).map(view).sort((a, b) => a.id.localeCompare(b.id));
}

/** Saving never authorizes, and always drops an earlier grant. */
export async function saveHttpAction(principal: string, raw: unknown) {
  const definition = parseHttpAction(raw);
  return change(principal, (store) => {
    if (!Object.hasOwn(store.actions, definition.id) && Object.keys(store.actions).length >= MAX_ACTIONS) throw new Error("http action limit reached");
    return view(store.actions[definition.id] = { definition, grant: null, updatedAt: new Date().toISOString() });
  });
}

/** The caller names the revision they reviewed, so an edit made in between is not approved unseen. */
export function authorizeHttpAction(principal: string, id: string, revision: string) {
  return change(principal, async (store) => {
    const row = find(store, id);
    if (httpActionRevision(row.definition) !== revision) throw new Error("http action changed; review it before authorizing");
    if (!(await workflowActionSecret(principal, row.definition.secret))) throw new Error("http action secret is missing or not a usable secret variable");
    row.grant = { revision, at: new Date().toISOString() };
    return view(row);
  });
}

export function revokeHttpAction(principal: string, id: string) {
  return change(principal, (store) => { const row = find(store, id); row.grant = null; return view(row); });
}

export function deleteHttpAction(principal: string, id: string) {
  return change(principal, (store) => { find(store, id); delete store.actions[id]; return { id, deleted: true }; });
}

/** Reads grant and secret fresh on every run, so a revoked grant or rotated secret takes effect at once. */
export async function resolveHttpAction(principal: string, id: string) {
  const row = find(await read(workflowGraphOwner(principal)), id);
  const definition = parseHttpAction(row.definition), revision = httpActionRevision(definition);
  if (row.grant?.revision !== revision) throw new Error("http action is not authorized");
  const secret = await workflowActionSecret(principal, definition.secret);
  if (!secret) throw new Error("http action secret is missing or not a usable secret variable");
  return { definition, revision, secret };
}
