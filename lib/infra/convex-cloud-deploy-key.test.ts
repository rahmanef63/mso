import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
const PAT = "pat_synthetic_12345678901234567890", DEPLOY_KEY = "prod:happy-otter-123|synthetic_deploy_key_1234567890abcdef";
let root: string;
let project: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-convex-runner-"));
  process.env.OS_INFRA_STORE = path.join(root, "infra.json");
  process.env.OS_FS_READ_ROOTS = root;
  process.env.OS_FS_WRITE_ROOTS = root;
  project = path.join(root, "project");
  await fs.mkdir(path.join(project, "convex"), { recursive: true });
  await fs.mkdir(path.join(project, "node_modules", ".bin"), { recursive: true });
  await fs.writeFile(
    path.join(project, "node_modules", ".bin", "convex"),
    "#!/bin/sh\nexit 0\n",
    { mode: 0o755 },
  );
  vi.resetModules();
});
afterEach(async () => {
  delete process.env.OS_INFRA_STORE;
  delete process.env.OS_FS_READ_ROOTS;
  delete process.env.OS_FS_WRITE_ROOTS;
  await fs.rm(root, { recursive: true, force: true });
  vi.resetModules();
});
async function seeded() {
  const { integrationManage } = await import("./connection-manage");
  await integrationManage({
    action: "user.create",
    user: "alice",
    confirm: true,
  });
  await integrationManage({
    action: "connection.create",
    user: "alice",
    provider: "convex-cloud",
    connection: "admin",
    authMethod: "personal",
    source: "direct",
    confirm: true,
  });
  const { withIntegrationSelection } = await import("./connection-service");
  const { setInfraProvider } = await import("./store");
  await withIntegrationSelection({ user: "alice", connection: "admin" }, () =>
    setInfraProvider("convex-cloud", { personalToken: PAT }),
  );
  return withIntegrationSelection;
}
const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
it("deploys from a custom functions directory with a stored deployment key, never minting or deleting it", async () => {
  const withSelection = await seeded();
  const { integrationManage } = await import("./connection-manage");
  const { setInfraProvider } = await import("./store");
  await integrationManage({action:"connection.create",confirm:true,user:"alice",provider:"convex",connection:"direct-prod",source:"direct",authMethod:"deployment"});
  await withSelection({user:"alice",connection:"direct-prod"},()=>setInfraProvider("convex",{deployKey:DEPLOY_KEY,deploymentName:"happy-otter-123"}));
  await fs.rm(path.join(project,"convex"),{recursive:true});
  await fs.mkdir(path.join(project,"src","convex"),{recursive:true});
  await fs.writeFile(path.join(project,"convex.json"),JSON.stringify({functions:"src/convex/"}));
  const fetchImpl = vi.fn(async () => json("https://happy-otter-123.convex.cloud"));
  const runCli: import("./convex-cloud-cli-runner").RunConvexCli = vi.fn(async (_exe,args,options)=>{
    expect(args).toEqual(["deploy","--yes"]);
    expect(options.env.CONVEX_DEPLOY_KEY).toBe(DEPLOY_KEY);
    return {code:0,stdout:"",stderr:"",durationMs:2};
  });
  const { deployConvexCloudProject } = await import("./convex-cloud-runner");
  const call = (deploymentName: string) => withSelection({user:"alice",connection:"direct-prod"},()=>deployConvexCloudProject({deploymentName,projectPath:project},{fetchImpl,runCli}));
  await expect(call("other-deployment")).rejects.toMatchObject({code:"convex_deploy_key_target_mismatch"});
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(runCli).not.toHaveBeenCalled();
  await expect(call("happy-otter-123")).resolves.toMatchObject({deployed:true});
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

it("rejects symlinked or oversized Convex configuration and functions outside the project", async () => {
  const { convexProjectContext } = await import("./convex-cloud-cli-runner");
  const config = path.join(project,"convex.json");
  const outside = path.join(root,"outside");
  await fs.mkdir(outside);
  const externalConfig = path.join(outside,"convex.json");
  await fs.writeFile(externalConfig,JSON.stringify({functions:"convex"}));
  await fs.symlink(externalConfig,config);
  await expect(convexProjectContext(project)).rejects.toMatchObject({code:"invalid_convex_project_config"});
  await fs.unlink(config);
  await fs.writeFile(config," ".repeat(64*1024+1));
  await expect(convexProjectContext(project)).rejects.toMatchObject({code:"invalid_convex_project_config"});
  await fs.writeFile(config,JSON.stringify({functions:"../outside"}));
  await expect(convexProjectContext(project)).rejects.toMatchObject({code:"convex_project_required"});
  await fs.symlink(outside,path.join(project,"linked-functions"));
  await fs.writeFile(config,JSON.stringify({functions:"linked-functions"}));
  await expect(convexProjectContext(project)).rejects.toMatchObject({code:"convex_project_required"});
});
