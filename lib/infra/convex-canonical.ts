import { IntegrationError } from "./identity";
import { convexCloudManagementToken, withConvexEphemeralDeployKey } from "./convex-cloud-key";
import {
  convexAuthHeaders,
  convexCanonicalOrigin,
  convexCheckedJson,
  convexDeploymentName,
  convexDeploymentOriginUrl,
  convexDestination,
  convexManagementUrl,
  parseConvexCanonical,
  parseConvexDomains,
  resolveConvexDeploymentOrigin,
  type ConvexRequestDestination,
  type FetchLike,
} from "./convex-cloud-core";

const EPHEMERAL_ACTIONS = [
  "deployment:env:view",
  "deployment:env:write",
] as const;
export async function getConvexCanonicalUrls(
  name: string,
  fetchImpl: FetchLike = fetch,
) {
  const deployment = convexDeploymentName(name),
    token = await convexCloudManagementToken();
  const canonical = await withConvexEphemeralDeployKey(
    deployment,
    token,
    [...EPHEMERAL_ACTIONS],
    async (deployKey) => {
      const origin = await resolveConvexDeploymentOrigin(deployment, deployKey, fetchImpl);
      const body = await convexCheckedJson(
        "convex_deployment",
        convexDeploymentOriginUrl(origin, "get_canonical_urls"),
        { method: "GET", headers: convexAuthHeaders(deployKey, "Convex") },
        fetchImpl,
      );
      return parseConvexCanonical(body);
    },
    fetchImpl,
  );
  return { deploymentName: deployment, ...canonical };
}
export async function setConvexCanonicalUrl(
  input: {
    deploymentName: string;
    requestDestination: ConvexRequestDestination;
    url?: string | null;
  },
  fetchImpl: FetchLike = fetch,
) {
  const deployment = convexDeploymentName(input.deploymentName),
    requestDestination = convexDestination(input.requestDestination),
    url = convexCanonicalOrigin(input.url),
    token = await convexCloudManagementToken();
  if (url) {
    const body = await convexCheckedJson(
      "convex_cloud",
      convexManagementUrl(deployment, "custom_domains"),
      { method: "GET", headers: convexAuthHeaders(token, "Bearer") },
      fetchImpl,
    );
    const host = new URL(url).hostname,
      custom = parseConvexDomains(body).find(
        (row) =>
          row.domain === host && row.requestDestination === requestDestination,
      );
    if (!custom)
      throw new IntegrationError("convex_canonical_domain_not_registered", 409);
    if (custom.verificationTime === null)
      throw new IntegrationError("convex_canonical_domain_not_verified", 409);
  }
  const canonical = await withConvexEphemeralDeployKey(
    deployment,
    token,
    [...EPHEMERAL_ACTIONS],
    async (deployKey) => {
      const origin = await resolveConvexDeploymentOrigin(deployment, deployKey, fetchImpl);
      await convexCheckedJson(
        "convex_deployment",
        convexDeploymentOriginUrl(origin, "update_canonical_url"),
        {
          method: "POST",
          headers: convexAuthHeaders(deployKey, "Convex"),
          body: JSON.stringify({ requestDestination, ...(url ? { url } : {}) }),
        },
        fetchImpl,
      );
      const body = await convexCheckedJson(
        "convex_deployment",
        convexDeploymentOriginUrl(origin, "get_canonical_urls"),
        { method: "GET", headers: convexAuthHeaders(deployKey, "Convex") },
        fetchImpl,
      );
      return parseConvexCanonical(body);
    },
    fetchImpl,
  );
  const selected =
    requestDestination === "convexCloud"
      ? canonical.convexCloudUrl
      : canonical.convexSiteUrl;
  if (url && selected !== url)
    throw new IntegrationError("convex_canonical_verification_failed", 502);
  if (!url) {
    const suffix =
      requestDestination === "convexCloud" ? ".convex.cloud" : ".convex.site";
    if (!new URL(selected).hostname.endsWith(suffix))
      throw new IntegrationError("convex_canonical_verification_failed", 502);
  }
  return {
    changed: true,
    deploymentName: deployment,
    requestDestination,
    canonical,
  };
}
