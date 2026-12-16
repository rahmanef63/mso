import { convexDeploymentName, resolveConvexDeploymentOrigin, type FetchLike } from "./convex-cloud-core";
import { readInfraProvider } from "./store";
import { deploymentNameFromConvexKey } from "./convex-deployment-key";
import {
  convexCliEnv,
  convexProjectContext,
  convexSnapshotContext,
  runConvexCli,
  throwConvexCliFailure,
  type RunConvexCli,
} from "./convex-cloud-cli-runner";
import {
  convexCloudManagementToken,
  withConvexEphemeralDeployKey,
} from "./convex-cloud-key";
import { IntegrationError } from "./identity";

type RunnerDeps = {
  fetchImpl?: FetchLike;
  runCli?: RunConvexCli;
};

const DEPLOY_TIMEOUT_MS = 4 * 60_000;
const IMPORT_TIMEOUT_MS = 8 * 60_000;

export async function deployConvexCloudProject(
  input: { deploymentName: string; projectPath: string },
  deps: RunnerDeps = {},
) {
  const deployment = convexDeploymentName(input.deploymentName);
  const values = await readInfraProvider("convex-cloud");
  const directKey = values.deployKey;
  const keyTarget = directKey && deploymentNameFromConvexKey(directKey);
  if (directKey && (values.deploymentName !== deployment || (keyTarget && keyTarget !== deployment)))
    throw new IntegrationError("convex_deploy_key_target_mismatch", 409);
  const { project, executable } = await convexProjectContext(input.projectPath);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const execute = deps.runCli ?? runConvexCli;

  const deploy = async (deployKey: string) => {
      const result = await execute(executable, ["deploy", "--yes"], {
        cwd: project,
        env: convexCliEnv(deployKey),
        timeoutMs: DEPLOY_TIMEOUT_MS,
      });
      if (result.code !== 0) throwConvexCliFailure("deploy", result, deployKey);
      return {
        deploymentName: deployment,
        projectPath: project,
        deployed: true,
        durationMs: result.durationMs,
      };
    };
  try {
    if (directKey) {
      // Resolve and pin the target before using the stored credential.
      await resolveConvexDeploymentOrigin(deployment, directKey, fetchImpl);
      return await deploy(directKey);
    }
    const token = await convexCloudManagementToken();
    return await withConvexEphemeralDeployKey(deployment, token, ["deployment:deploy"], deploy, fetchImpl);
  } catch (error) {
    if (error instanceof IntegrationError && error.code === "convex_cloud_http_404") {
      const inaccessible = new IntegrationError("convex_deployment_not_accessible_with_this_token", 409);
      inaccessible.message = "This Convex connection cannot access the deployment. Check its name and select a connection with access to its team.";
      throw inaccessible;
    }
    throw error;
  }
}

export async function importConvexCloudSnapshot(
  input: {
    deploymentName: string;
    projectPath: string;
    snapshotPath: string;
    mode: "replace-all" | "append";
  },
  deps: RunnerDeps = {},
) {
  const deployment = convexDeploymentName(input.deploymentName);
  if (input.mode !== "replace-all" && input.mode !== "append")
    throw new IntegrationError("invalid_convex_import_mode");
  const token = await convexCloudManagementToken();
  const { project, executable } = await convexProjectContext(input.projectPath);
  const snap = await convexSnapshotContext(input.snapshotPath);
  const fetchImpl = deps.fetchImpl ?? fetch;
  const execute = deps.runCli ?? runConvexCli;

  try {
    return await withConvexEphemeralDeployKey(
      deployment,
      token,
      ["deployment:data:view", "deployment:data:write", "deployment:backups:view", "deployment:backups:import"],
      async (deployKey) => {
        const modeFlag =
          input.mode === "replace-all" ? "--replace-all" : "--append";
        const result = await execute(
          executable,
          ["import", snap.stagedSnapshot, modeFlag, "--yes"],
          {
            cwd: project,
            env: convexCliEnv(deployKey),
            timeoutMs: IMPORT_TIMEOUT_MS,
          },
        );
        if (result.code !== 0)
          throwConvexCliFailure("import", result, deployKey);
        return {
          deploymentName: deployment,
          projectPath: project,
          imported: true,
          mode: input.mode,
          snapshot: {
            path: snap.snapshot,
            bytes: snap.size,
            sha256: snap.sha256,
          },
          durationMs: result.durationMs,
        };
      },
      fetchImpl,
    );
  } finally {
    await snap.cleanup();
  }
}
