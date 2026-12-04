/** Extract only the public target from a standard Convex deployment-scoped key.
 * Project/preview keys and older opaque keys have no unambiguous deployment target.
 * Parsing never replaces provider authentication.
 */
export function deploymentNameFromConvexKey(key: string): string | undefined {
  return /^(?:prod|dev):([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\|[^\s|]+$/.exec(key)?.[1];
}
