import { deploymentNameFromConvexKey } from "./convex-deployment-key";
import { createHash } from "node:crypto";
import { convexDeploymentKind } from "./catalog";
import { createConnectionIn } from "./connection-service";
import { mutateIntegrationState, readIntegrationState } from "./connection-storage";
import {
  convexAuthHeaders,
  convexCheckedJson,
  convexDeploymentName,
  convexDeploymentOriginUrl,
  resolveConvexDeploymentOrigin,
} from "./convex-cloud-core";
import { withConvexEphemeralDeployKey } from "./convex-cloud-key";
import { obj } from "./http";
import {
  connectionLabel,
  IntegrationError,
  resolveSharedConnection,
  selectConnection,
  type ConnectionSelector,
  type IntegrationState,
} from "./identity";

import { createProject, listProjects, listTeams, platform } from "./convex-provision-api";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

function selectConvex(state: IntegrationState, selection: ConnectionSelector) {
  if (!selection.connection) throw new IntegrationError("connection_required", 409);
  try {
    return selectConnection(state, "convex", selection);
  } catch (error) {
    if (!(error instanceof IntegrationError) || error.code !== "connection_not_found") throw error;
    return selectConnection(state, "convex-cloud", selection);
  }
}

function tokenFor(values: Record<string, string>) {
  if (convexDeploymentKind(values) === "self-hosted")
    throw new IntegrationError("convex_operation_unsupported_for_kind", 409);
  const token = values.teamToken || values.personalToken;
  if (!token) throw new IntegrationError("convex_management_token_required", 409);
  return token;
}

function deployKeyId(deployment: string, name: string) {
  const hash = createHash("sha256").update(deployment).update("\0").update(name).digest("hex").slice(0, 16);
  return `deploy-${deployment.slice(0, 40).replace(/-+$/, "")}-${hash}`;
}

function assertUnusedConnection(state: IntegrationState, user: string, id: string) {
  const rows = state.users[user].connections;
  if (Object.hasOwn(rows.convex ?? {}, id) || Object.hasOwn(rows["convex-cloud"] ?? {}, id))
    throw new IntegrationError("connection_exists", 409);
}

async function verifyDeployKey(deployment: string, key: unknown) {
  if (typeof key !== "string" || key.length < 20 || key.length > 4096 ||
      /[\x00-\x1f\x7f]/.test(key) || deploymentNameFromConvexKey(key) !== deployment)
    throw new IntegrationError("invalid_convex_deploy_key_response", 502);
  const origin = await resolveConvexDeploymentOrigin(deployment, key, fetch);
  return { deployKey: key, origin };
}

async function createDeployKey(args: Record<string, unknown>, selection: ConnectionSelector) {
  const deploymentName = convexDeploymentName(args.deploymentName);
  const name = connectionLabel(args.name);
  const id = deployKeyId(deploymentName, name);
  const state = await readIntegrationState();
  const selected = selectConvex(state, selection);
  const { user } = selected;
  const exact = { ...selection, user };
  if (selected.connection.source !== "direct") throw new IntegrationError("external_source_requires_own_executor", 409);
  // A share grants use of the existing credential, not issuance of a new reusable credential.
  if (selected.connection.sharedFrom) throw new IntegrationError("shared_alias_readonly", 409);
  const token = tokenFor(selected.connection.values);
  assertUnusedConnection(state, user, id);
  const path = `/deployments/${deploymentName}`;
  const row = obj(await platform(`${path}/create_deploy_key`, token, {
    name,
    allowedActions: ["deployment:deploy"],
  }));
  try {
    const { deployKey } = await verifyDeployKey(deploymentName, row.deployKey);
    await mutateIntegrationState((latest) => {
      const current = selectConvex(latest, exact).connection;
      if (latest.users[user].uid !== state.users[user].uid ||
          current.uid !== selected.connection.uid || current.revision !== selected.connection.revision)
        throw new IntegrationError("connection_changed", 409);
      assertUnusedConnection(latest, user, id);
      const profile = latest.users[user];
      const originalDefault = profile.defaults.convex;
      const saved = createConnectionIn(latest, { user, provider: "convex", connection: id, label: name, authMethod: "deployment" });
      if (originalDefault === undefined) delete profile.defaults.convex;
      else profile.defaults.convex = originalDefault;
      saved.values = { deploymentName, deployKey, deploymentKind: "cloud" };
      saved.verifiedAt = Date.now();
    });
  } catch (error) {
    try {
      const deployKey = row.deployKey;
      // Revoke the exact key where possible, including when its target failed validation.
      const cleanupId = typeof deployKey === "string" && deployKey.length <= 4096 && /^[!-~]+$/.test(deployKey)
        ? deployKey : name;
      await platform(`${path}/delete_deploy_key`, token, { id: cleanupId });
    } catch {
      throw new IntegrationError("convex_deploy_key_store_and_cleanup_failed", 502);
    }
    throw error;
  }
  return { user, provider: "convex", connection: id, deploymentName, name, saved: true };
}

export async function runConvexProvision(operation: string, args: Record<string, unknown>, selection: ConnectionSelector) {
  if (operation === "convex.deployKey.create") return createDeployKey(args, selection);

  const state = await readIntegrationState();
  const selected = selectConvex(state, selection);
  if (selected.connection.source !== "direct") throw new IntegrationError("external_source_requires_own_executor", 409);
  const { values } = resolveSharedConnection(state, selected.user, selected.connection).connection;
  const token = tokenFor(values);
  const teamScoped = Boolean(values.teamToken);
  switch (operation) {
    case "convex.teams.list":
      return { teams: await listTeams(token, teamScoped) };
    case "convex.projects.list":
      return listProjects(args, token, teamScoped);
    case "convex.project.create":
      return createProject(args, token, teamScoped);
    default:
      throw new IntegrationError("provider_operation_mismatch");
  }
}

export async function setConvexSecret(args: Record<string, unknown>, value: string, selection: ConnectionSelector, expected?: {uid: string; revision: number}) {
  const deploymentName = convexDeploymentName(args.deploymentName);
  const key = args.key;
  if (typeof key !== "string" || !ENV_NAME.test(key)) throw new IntegrationError("invalid_convex_env_name");
  if (typeof value !== "string" || !value.length || Buffer.byteLength(value) > 8192)
    throw new IntegrationError("invalid_convex_env_value");
  const state = await readIntegrationState();
  const selected = selectConvex(state, selection);
  if (selected.connection.source !== "direct") throw new IntegrationError("external_source_requires_own_executor", 409);
  if (expected && (selected.connection.sharedFrom || selected.connection.uid !== expected.uid || selected.connection.revision !== expected.revision))
    throw new IntegrationError("connection_changed_reopen_setup", 409);
  const { values } = resolveSharedConnection(state, selected.user, selected.connection).connection;
  const token = tokenFor(values);
  await withConvexEphemeralDeployKey(deploymentName, token, ["deployment:env:write"], async (deployKey) => {
    const { origin } = await verifyDeployKey(deploymentName, deployKey);
    const result = obj(await convexCheckedJson("convex_deployment", convexDeploymentOriginUrl(origin, "update_environment_variables"), {
      method: "POST",
      headers: convexAuthHeaders(deployKey, "Convex"),
      body: JSON.stringify({ changes: [{ name: key, value, secret: true }] }),
    }, fetch));
    if (!Array.isArray(result.changes) || !result.changes.some((change) =>
      obj(change).name === key && obj(obj(change).after).secret === true))
      throw new IntegrationError("convex_env_secret_visibility_unconfirmed", 502);
  }, fetch);
  return { deploymentName, key, updated: true };
}
