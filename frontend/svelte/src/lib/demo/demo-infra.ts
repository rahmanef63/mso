import type { CloudflareZone, DokployProject } from "../infra/infra-workspace-api.ts";
import { json } from "./demo-fs.ts";

const projects: DokployProject[] = [{ projectId: "demo-project", name: "MSO Demo" }];
const zones: CloudflareZone[] = [{ id: "demo-zone", name: "demo.example.test" }];

export function demoInfraGet(url: URL): Response | undefined {
  const path = url.pathname;
  if (path !== "/api/v1/infra/dokploy/projects" && path !== "/api/v1/infra/cloudflare/zones") return undefined;
  if (["user", "connection", "cwd"].some((key) => url.searchParams.has(key))) {
    return json({ error: "Connection selection is not available in the offline demo.", demo: true }, 501);
  }
  return json(path === "/api/v1/infra/dokploy/projects" ? { projects } : { zones });
}
