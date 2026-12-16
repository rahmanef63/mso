/** Extract only the public target from a standard Convex deployment-scoped key.
 * Project/preview keys and older opaque keys have no unambiguous deployment target.
 * Parsing never replaces provider authentication.
 */
export function deploymentNameFromConvexKey(key: string): string | undefined {
  return /^(?:prod|dev):([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\|[^\s|]+$/.exec(key)?.[1];
}

export function normalizeConvexDeploymentName(value: string): string {
  const clean = value.replace(/^(?:prod|dev):/, "");
  return /^(?:https:\/\/)?([a-z0-9-]+)(?:\.[a-z0-9-]+)*\.convex\.cloud\/?$/i.exec(clean)?.[1].toLowerCase() ?? clean;
}

export function normalizeConvexDeployKey(value: string): string {
  const clean = value.replace(/^CONVEX_DEPLOY_KEY=\s*/, "").trim();
  const quote = clean[0];
  return (quote === '"' || quote === "'") && clean.endsWith(quote)
    ? clean.slice(1, -1).trim()
    : clean;
}

export function normalizeConvexDeploymentFields(out: Record<string, string>) {
  if (out.deploymentName) {
    out.deploymentName = normalizeConvexDeploymentName(out.deploymentName);
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(out.deploymentName)) throw new Error("Invalid deployment name");
  }
  if (out.deployKey) {
    out.deployKey = normalizeConvexDeployKey(out.deployKey);
    if (!out.deployKey || /[\s'"]/.test(out.deployKey)) throw new Error("Invalid Convex deployment key");
  }
}
