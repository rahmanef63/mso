import { IntegrationError, type ConnectionSelector } from "./identity";
import { runConvexProvision } from "./convex-provision";
import { runGithubOperation } from "./github-operations";
import { runVercelOperation } from "./vercel-operations";
import { environmentTarget } from "./setup-environment";
import { PROVIDER_FIELDS, isEnvironmentSetup, isProviderOperation } from "./provider-operation-contract";

export function providerOperation(operation: string, args: Record<string, unknown>, selection: ConnectionSelector) {
  if (!isProviderOperation(operation)) return;
  const provider = operation.split(".")[0];
  return {
    provider, fields: PROVIDER_FIELDS[operation] as readonly string[],
    async run() {
      if (!selection.user || !selection.connection) throw new IntegrationError("choose_user_and_connection", 409);
      if (isEnvironmentSetup(operation)) {
        // A transport must explicitly request a private form. A workflow or CLI
        // can safely display this next step without gaining a bearer capability.
        const target = environmentTarget(provider, operation, args);
        return { privateSetupRequired: true, tool: "integration_setup_open", operation, arguments: target.args };
      }
      if (provider === "github") return runGithubOperation(operation, args, selection);
      if (provider === "vercel") return runVercelOperation(operation, args, selection);
      return runConvexProvision(operation, args, selection);
    },
  };
}
