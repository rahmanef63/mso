import { obj } from "./http";
import { IntegrationError } from "./identity";
import { convexCloudManagementToken, withConvexEphemeralDeployKey } from "./convex-cloud-key";
import {
  convexAuthHeaders,
  convexCheckedJson,
  convexDeploymentName,
  resolveConvexDeploymentOrigin,
  type FetchLike,
} from "./convex-cloud-core";

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
function requestedNames(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32)
    throw new IntegrationError("invalid_convex_env_names");
  const names = [...new Set(value.map((item) => (typeof item === "string" ? item.trim() : "")))];
  if (names.some((name) => !ENV_NAME.test(name)))
    throw new IntegrationError("invalid_convex_env_names");
  return names;
}
export async function getConvexEnvPresence(
  input: { deploymentName: string; names: string[] },
  fetchImpl: FetchLike = fetch,
) {
  const deploymentName = convexDeploymentName(input.deploymentName);
  const names = requestedNames(input.names);
  const token = await convexCloudManagementToken();
  return withConvexEphemeralDeployKey(deploymentName, token, ["deployment:env:view"], async deployKey => {
    const origin = await resolveConvexDeploymentOrigin(deploymentName, deployKey, fetchImpl);
    // The REST list_environment_variables endpoint omits secret names. The
    // official CLI query includes their names and needs only env:view.
    const result = obj(await convexCheckedJson("convex_deployment", origin + "/api/query", {
      method: "POST",
      headers: convexAuthHeaders(deployKey, "Convex"),
      body: JSON.stringify({ path: "_system/cli/queryEnvironmentVariables", args: [{}], format: "json" }),
    }, fetchImpl));
    if (result.status !== "success" || !Array.isArray(result.value))
      throw new IntegrationError("invalid_convex_environment_response", 502);
    const keys = new Set(result.value.map(raw => {
      const { name } = obj(raw);
      if (typeof name !== "string") throw new IntegrationError("invalid_convex_environment_response", 502);
      return name;
    }));
    return { deploymentName, presence: Object.fromEntries(names.map(name => [name, keys.has(name)])) };
  }, fetchImpl);
}
