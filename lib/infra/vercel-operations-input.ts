import { looksLikeCredential } from "./provider-public-data";
import { IntegrationError } from "./identity";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const PUBLIC_PREFIX = /^(?:PUBLIC_|NEXT_PUBLIC_|VITE_|REACT_APP_|EXPO_PUBLIC_|GATSBY_|VUE_APP_|NUXT_PUBLIC_)/i;
const PUBLIC_NAME = /^PUBLIC_[A-Za-z0-9_]+$/;
const SECRET_NAME = /SECRET|TOKEN|PRIVATE|PASS(?:WORD|PHRASE|WD)|CREDENTIAL|AUTHORIZATION|BEARER|DATABASE_URL|CONNECTION_STRING|(?:^|_)(?:(?:API|APP|ACCESS|SIGNING)?KEY|DSN)(?:_|$)/i;

export function identifier(value: unknown, field: string) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(clean)) {
    throw new IntegrationError(`invalid_vercel_${field}`);
  }
  return clean;
}

export function pageLimit(value: unknown, fallback: number) {
  const count = value === undefined ? fallback : value;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 100) {
    throw new IntegrationError("invalid_vercel_limit");
  }
  return count;
}

export function isEnvTarget(value: unknown): value is string {
  return value === "production" || value === "preview" || value === "development";
}

export function envTarget(value: unknown) {
  if (!isEnvTarget(value)) throw new IntegrationError("invalid_vercel_target");
  return value;
}

export function envKey(value: unknown): string | undefined {
  return typeof value === "string" && ENV_NAME.test(value) ? value : undefined;
}

function envDestination(args: Record<string, unknown>) {
  const project = identifier(args.project, "project");
  const key = envKey(typeof args.key === "string" ? args.key.trim() : args.key);
  if (!key) throw new IntegrationError("invalid_vercel_key");
  const values = Array.isArray(args.target) ? args.target : [args.target];
  if (!values.length || values.length > 3) throw new IntegrationError("invalid_vercel_target");
  const target = [...new Set(values.map(envTarget))].sort();
  const teamId = args.teamId === undefined ? undefined : identifier(args.teamId, "team_id");
  return { project, key, target, ...(teamId === undefined ? {} : { teamId }) };
}

export function validateVercelSecretTarget(args: Record<string, unknown>) {
  const destination = envDestination(args);
  if (PUBLIC_PREFIX.test(destination.key)) throw new IntegrationError("vercel_secret_name_required");
  if (destination.target.includes("development")) throw new IntegrationError("invalid_vercel_target");
  return destination;
}

export function validateVercelPublicTarget(args: Record<string, unknown>) {
  const destination = envDestination(args);
  if (!PUBLIC_NAME.test(destination.key) || SECRET_NAME.test(destination.key)) {
    throw new IntegrationError("vercel_public_environment_name_required");
  }
  return destination;
}

export function envValue(value: unknown, secret: boolean) {
  if (!secret && typeof value === "string" && looksLikeCredential(value)) {
    throw new IntegrationError("secret_input_forbidden");
  }
  const limit = secret ? 8192 : 4096;
  const controls = secret ? /[\x00\r\n]/ : /[\x00-\x1f\x7f]/;
  if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value) > limit || controls.test(value)) {
    throw new IntegrationError(secret ? "invalid_vercel_secret_value" : "invalid_vercel_value");
  }
  return value;
}
