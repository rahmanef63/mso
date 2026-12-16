import { SetupError } from "./setup-error";
import { convexDeploymentName } from "./convex-cloud-core";
import { setConvexSecret } from "./convex-provision";
import { IntegrationError, type ConnectionSelector } from "./identity";
import { validateVercelSecretTarget } from "./vercel-operations-input";
import { setVercelSecret } from "./vercel-operations";

import { PROVIDER_FIELDS, isEnvironmentSetup } from "./provider-operation-contract";

export function environmentTarget(provider: string, operation: unknown, raw: unknown) {
  if (!isEnvironmentSetup(operation) || !operation.startsWith(provider + "."))
    throw new IntegrationError("provider_operation_mismatch");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new IntegrationError("invalid_tool_arguments");
  const args = raw as Record<string, unknown>;
  const allowed: readonly string[] = PROVIDER_FIELDS[operation];
  if (Object.keys(args).some(k => !allowed.includes(k))) throw new IntegrationError("invalid_tool_arguments");
  if (provider === "convex") {
    const deploymentName = convexDeploymentName(args.deploymentName);
    if (typeof args.key !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(args.key))
      throw new IntegrationError("invalid_convex_env_name");
    return { provider: "convex" as const, args: { deploymentName, key: args.key } };
  }
  return { provider: "vercel" as const, args: validateVercelSecretTarget(args) };
}
export type EnvironmentTarget = ReturnType<typeof environmentTarget>;

export function environmentDescriptor(target: EnvironmentTarget) {
  const destination = target.provider === "convex" ? target.args.deploymentName :
    [target.args.teamId, target.args.project, target.args.target.join(", ")].filter(Boolean).join(" / ");
  const key = target.args.key;
  return {
    environment: true,
    title: target.provider === "convex" ? "Convex environment" : "Vercel environment",
    store: "Sent once to the selected provider. MSO does not retain the environment value.",
    fields: [{ key: "environmentValue", label: key, required: true, stored: false, secret: true,
      description: "Set or replace " + key + " on " + destination + ". Check the destination before saving." }],
    guidance: {
      url: target.provider === "convex" ? "https://dashboard.convex.dev/" : "https://vercel.com/dashboard",
      reference: target.provider === "convex" ? "https://docs.convex.dev/production/environment-variables" : "https://vercel.com/docs/environment-variables",
      steps: ["Check the named connection and destination.", "Enter the value here only. An existing value will be replaced."],
    },
  };
}

export async function submitEnvironment(target: EnvironmentTarget, value: string, selection: ConnectionSelector, expected: {uid: string; revision: number}) {
  if (target.provider === "convex") return setConvexSecret(target.args, value, selection, expected);
  return setVercelSecret(target.args, value, selection, fetch, expected);
}

export type EnvironmentPurpose = { operation: unknown; arguments: unknown; confirm: unknown };
export function bindEnvironment(provider: string, values: Record<string, string>, purpose?: EnvironmentPurpose) {
  if (!purpose) return;
  if (purpose.confirm !== true) throw new SetupError("confirmation_required", 403);
  const environment = environmentTarget(provider, purpose.operation, purpose.arguments);
  if (environment.provider === "convex") {
    if (!values.teamToken && !values.personalToken) throw new SetupError("convex_management_token_required", 409);
  } else {
    if (!values.apiKey) throw new SetupError("vercel_token_missing", 409);
    const { teamId } = environment.args;
    if (teamId && teamId !== values.teamId) throw new SetupError("vercel_team_scope_mismatch", 409);
    if (values.teamId) environment.args.teamId = values.teamId;
  }
  return environment;
}
