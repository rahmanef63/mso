import { CUSTOM_API_PROVIDER } from "./custom-api-config";
import { SetupError } from "./setup-error";
export { SetupError } from "./setup-error";
import { environmentDescriptor, environmentTarget, submitEnvironment, bindEnvironment, type EnvironmentPurpose, type EnvironmentTarget } from "./setup-environment";
import { GOOGLE_APP_PROVIDER, googleRedirectUri, isGoogleProvider } from "./google-native-config";
import { createHash, randomBytes } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { withSecurityStoreLock } from "@/lib/security-store-lock";
import { canonicalProviderId, getInfraProviderDefinition, isInfraProviderId, normalizeInfraValues } from "./catalog";
import { doctorInfraProvider } from "./clients";
import { INFRA_STORE_PATH } from "./connection-storage";
import { credentialSnapshot, saveConnectionValues } from "./connection-service";
import { connectionMethod } from "./connection-registry";
import { IntegrationError, type ConnectionSelector } from "./identity";
import { setupMethod, type SetupMethod } from "./setup-guidance";
import type { InfraProviderId } from "./types";
import { deploymentNameFromConvexKey } from "./convex-deployment-key";
import { CONVEX_TEAM_TOKEN_IN_PERSONAL_FIELD } from "./convex-doctor";

export const SETUP_TTL_MS = 10 * 60_000;
export const SETUP_MAX_BODY = 16 * 1024;
export const SETUP_MAX_ATTEMPTS = 5;
const ROOT = path.join(path.dirname(INFRA_STORE_PATH), "integration-setup");
type Grant = { environment?: EnvironmentTarget; user: string; connection: string; uid: string; revision: number; provider: InfraProviderId; method: SetupMethod; principal: string; expiresAt: number; attempts: number; used: boolean };
const invalid = () => new SetupError("setup_expired_or_invalid", 401);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
async function ensureRoot() {
  await fs.mkdir(ROOT, { recursive: true, mode: 0o700 });
  const st = await fs.lstat(ROOT);
  if (!st.isDirectory() || st.isSymbolicLink() || (typeof process.getuid === "function" && st.uid !== process.getuid())) throw invalid();
  await fs.chmod(ROOT, 0o700);
}
function grantPath(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalid();
  return path.join(ROOT, `${hash(token)}.json`);
}
async function readGrant(file: string): Promise<Grant> {
  let handle;
  try {
    handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const st = await handle.stat();
    if (!st.isFile() || st.size > 2048 || (st.mode & 0o077) || (typeof process.getuid === "function" && st.uid !== process.getuid())) throw invalid();
    const g = JSON.parse(await handle.readFile("utf8")) as Grant;
    if (!g.user || !g.connection || !g.uid || !Number.isInteger(g.revision) || !isInfraProviderId(g.provider) || !g.principal || !Number.isFinite(g.expiresAt) || !Number.isInteger(g.attempts) || g.attempts < 0) throw invalid();
    setupMethod(g.provider, g.method);
    if (g.environment) g.environment = environmentTarget(g.provider, g.environment.provider + ".env.secretSetup", g.environment.args);
    return g;
  } catch { throw invalid(); } finally { await handle?.close(); }
}
function active(g: Grant) {
  if (g.used || g.expiresAt <= Date.now()) throw invalid();
  if (g.attempts >= SETUP_MAX_ATTEMPTS) throw new SetupError("setup_attempts_exhausted", 429);
}
async function target(g: Grant) {
  const snapshot=await credentialSnapshot(g.provider,{user:g.user,connection:g.connection,source:"direct",authMethod:g.method});
  if(snapshot.connection.uid!==g.uid||snapshot.connection.revision!==g.revision)throw new SetupError("connection_changed_reopen_setup",409);
  return snapshot.connection;
}
async function schema(g: Grant) {
  const c=await target(g),method=connectionMethod(g.provider,"direct",g.method);
  let redirectUri: string | undefined;
  if(g.provider===GOOGLE_APP_PROVIDER)try{redirectUri=googleRedirectUri()}catch{}
  return {
    user:g.user,connection:c.id,label:c.label,source:c.source,authMethod:c.authMethod,scope:c.scope,
    provider:g.provider,title:getInfraProviderDefinition(g.provider).title,method:g.method,
    ...(redirectUri?{redirectUri}:{}),expiresAt:g.expiresAt,remainingAttempts:SETUP_MAX_ATTEMPTS-g.attempts,store:"MSO named connection · owner-only permissions (0600)",
    fields:method.fields.map(f=>({...f,stored:Boolean(c.values[f.key]), ...(canonicalProviderId(g.provider)==="convex" && g.method==="deployment" && f.key==="deploymentName" ? {required:false}: {})})),guidance:method.guidance,
    ...(g.environment ? environmentDescriptor(g.environment) : {}),
  };
}
export async function openIntegrationSetup(provider: string, principal: string, method?: string, selection:ConnectionSelector={}, purpose?: EnvironmentPurpose) {
  if (!isInfraProviderId(provider)) throw new SetupError("unknown_provider", 400);
  if (isGoogleProvider(provider)) throw new SetupError("google_use_native_authorization", 409);
  if (!principal || principal.length > 256) throw new SetupError("authenticated_principal_required", 403);
  // A UI must never guess which user's deployment to rotate.
  if(!selection.user||!selection.connection)throw new SetupError("choose_user_and_connection",409);
  const snapshot=await credentialSnapshot(provider,selection),c=snapshot.connection;
  const selectedMethod=setupMethod(provider,method??c.authMethod);
  if(selectedMethod!==c.authMethod)throw new SetupError("connection_auth_mismatch",409);
  const environment = bindEnvironment(provider, c.values, purpose);
  await ensureRoot();
  return withSecurityStoreLock(path.join(ROOT, "issuance"), async () => {
    let activeCount = 0;
    for (const name of await fs.readdir(ROOT)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const file = path.join(ROOT, name);let previous:Grant;
      try{previous=await readGrant(file);}catch{await fs.unlink(file);continue;}
      if (previous.used || previous.expiresAt <= Date.now()) await fs.unlink(file);
      else if (previous.attempts < SETUP_MAX_ATTEMPTS) activeCount++;
    }
    if (activeCount >= 256) throw new SetupError("too_many_setup_sessions", 429);
    const token = randomBytes(32).toString("base64url");
    const grant: Grant = { environment, user:snapshot.user,connection:c.id,uid:c.uid,revision:c.revision,provider, principal, method: selectedMethod, expiresAt: Date.now() + SETUP_TTL_MS, attempts: 0, used: false };
    const descriptor = await schema(grant);
    await fs.writeFile(grantPath(token), JSON.stringify(grant), { mode: 0o600, flag: "wx" });
    return { token, setup: descriptor };
  });
}
export async function describeIntegrationSetup(token: string) {
  const grant = await readGrant(grantPath(token)); active(grant); return schema(grant);
}
export async function consumeIntegrationSetup(token: string, raw: unknown) {
  const file = grantPath(token);
  return withSecurityStoreLock(file, async () => {
    const grant = await readGrant(file);
    try { return await saveSetupGrant(file, grant, raw); }
    catch (error) {
      const safe = error instanceof SetupError ? error : error instanceof IntegrationError
        ? new SetupError(error.code, error.status) : new SetupError("setup_unavailable", 503);
      safe.remainingAttempts = grant.used || grant.expiresAt <= Date.now() ? 0 : Math.max(0, SETUP_MAX_ATTEMPTS - grant.attempts);
      safe.auditTarget = { principal: grant.principal, provider: grant.provider, connection: grant.connection, user: grant.user };
      throw safe;
    }
  });
}

async function saveSetupGrant(file: string, grant: Grant, raw: unknown) {
  active(grant);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new SetupError("invalid_fields", 400);
  if (grant.environment) {
    const { environmentValue } = raw as Record<string, unknown>;
    if (Object.keys(raw).length !== 1 || typeof environmentValue !== "string" || !environmentValue.length ||
        Buffer.byteLength(environmentValue) > 8192 || environmentValue.includes("\0"))
      throw new SetupError("invalid_fields", 400, "Enter one environment value of at most 8192 bytes.", "environmentValue");
    await target(grant);
    // Consume before the external write. A lost response must never allow replay.
    grant.used = true;
    await fs.writeFile(file, JSON.stringify(grant), { mode: 0o600 });
    const { provider, user, connection, principal, uid, revision } = grant;
    await submitEnvironment(grant.environment, environmentValue, { user, connection }, { uid, revision });
    return { ok: true, verified: true, configurationOnly: false, provider, user, connection, principal, environment: true };
  }
  const fields = connectionMethod(grant.provider, "direct", grant.method).fields;
  const cleaned: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(raw)) {
    const field = fields.find(f => f.key === key);
    if (!field || typeof value !== "string") throw new SetupError("invalid_fields", 400);
    const trimmed = value.trim();
    if (trimmed.length > 4096 || /[\x00-\x1f\x7f]/.test(trimmed)) {
      throw new SetupError("invalid_fields", 400, `${field.label} must be a single line of at most 4096 characters. Remove any embedded tabs or line breaks.`, key);
    }
    cleaned[key] = trimmed;
  }
  let updates;
  try { updates = normalizeInfraValues(grant.provider, cleaned); }
  catch (error) {
    if (error instanceof Error && error.message === "Invalid deployment name") {
      throw new SetupError("invalid_credential_format", 400, "Enter the Deployment name as the hostname prefix, such as example-cloud-123, or paste its Convex Cloud URL.", "deploymentName");
    }
    if (error instanceof Error && error.message === "Invalid Convex deployment key") throw invalidConvexKey();
    throw new SetupError("invalid_credential_format", 400);
  }
  if (!Object.keys(updates).length && fields.some(f => f.required)) throw new SetupError("enter_at_least_one_value", 400);
  const stored = (await target(grant)).values;
  if (canonicalProviderId(grant.provider)==="convex" && grant.method==="deployment") {
    const key = updates.deployKey ?? stored.deployKey;
    const inferred = key && deploymentNameFromConvexKey(key);
    const expectedName = updates.deploymentName ?? stored.deploymentName;
    if (key && /^(?:preview|project):/.test(key)) throw new SetupError("convex_deployment_key_type", 400, "Deployment key is a preview or project key. Generate a Production Deploy Key in Convex Settings → Deploy Keys.", "deployKey");
    if (key && /^(?:prod|dev):/.test(key) && !inferred) throw invalidConvexKey();
    if (key?.startsWith("dev:") && (!stored.deployKey?.startsWith("dev:") || inferred !== stored.deploymentName)) {
      throw new SetupError("convex_deployment_key_type", 400, "Deployment key is a development key. Generate a Production Deploy Key for this connection in Convex Settings → Deploy Keys.", "deployKey");
    }
    if (inferred && expectedName && inferred !== expectedName) {
      const targetName = stored.deploymentName && stored.deploymentName === expectedName ? `the saved deployment ${expectedName}` : "the deployment name entered";
      throw new SetupError("convex_deployment_key_target_mismatch", 400, `Deployment key targets ${inferred}. Use the key for ${targetName}, or create a separate connection for ${inferred}.`, "deployKey");
    }
    if (inferred && !expectedName) updates.deploymentName = inferred;
  }
  const candidate = Object.fromEntries(fields.filter(f => updates[f.key] || stored[f.key]).map(f => [f.key, updates[f.key] ?? stored[f.key]]));
  const missing = fields.filter(f => f.required && !candidate[f.key]);
  if (missing.length) throw new SetupError("required_fields_missing", 400, `Enter the missing fields: ${missing.map(f => f.label).join(", ")}.`, missing[0].key);
  grant.attempts++;
  await fs.writeFile(file, JSON.stringify(grant), { mode: 0o600 });
  // Probe candidate values before mutating the real store. Only safe enums/status
  // escape this boundary, never provider response text or credential values.
  //
  // `mso-password` is local-only: it records what another installation's login
  // password is, and there is no endpoint to check it against without signing in to
  // that host and burning its login rate limit. Google's app id is the same shape of
  // fact. Both are saved without live verification, and the summary says so.
  // A sign-in happens after this form, and a custom API without a test path names nothing to probe.
  const localOnly = grant.provider === GOOGLE_APP_PROVIDER || grant.provider === "mso-password" || grant.method === "oauth2" || (grant.provider === CUSTOM_API_PROVIDER && !candidate.testPath);
  const result = localOnly ? { ok: true } : await doctorInfraProvider(grant.provider, candidate, grant.method);
  if ("detail" in result && result.detail === CONVEX_TEAM_TOKEN_IN_PERSONAL_FIELD && canonicalProviderId(grant.provider) === "convex" && grant.method === "personal") {
    throw new SetupError("convex_team_token_requires_team_method", 422, "This is a Convex Team access token. Create a new named Convex connection using Team access token and paste it into that setup form.", "personalToken");
  }
  if (result.ok === false && canonicalProviderId(grant.provider) === "convex" && grant.method === "deployment") {
    throw new SetupError("credential_validation_failed", 422, "Convex could not verify the Deployment key. Check that it is active and belongs to this deployment, then retry.", "deployKey");
  }
  if (result.ok !== true) throw new SetupError(result.ok === null ? "live_validation_unavailable" : "credential_validation_failed", 422);
  if (grant.expiresAt <= Date.now()) throw invalid();
  grant.used = true;
  await fs.writeFile(file, JSON.stringify(grant), { mode: 0o600 });
  await saveConnectionValues(grant.provider,{user:grant.user,connection:grant.connection},updates,{uid:grant.uid,revision:grant.revision},!localOnly);
  return { ok: true, verified: !localOnly, configurationOnly: localOnly, provider: grant.provider,user:grant.user,connection:grant.connection,principal: grant.principal };
}

function invalidConvexKey() {
  return new SetupError("invalid_credential_format", 400, "Paste the complete Deployment key on one line. A production key starts with prod: and includes a | separator.", "deployKey");
}
