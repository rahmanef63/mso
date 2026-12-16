import { expect, it, vi } from "vitest";
import { resolveConvexDeploymentOrigin } from "./convex-cloud-core";
import { withConvexEphemeralDeployKey } from "./convex-cloud-key";

it("pins deployment calls to the HTTPS service on its standard port", async () => {
  await expect(resolveConvexDeploymentOrigin("example", "fixture",
    async () => Response.json("https://example.eu.convex.cloud:8443")))
    .rejects.toMatchObject({ code: "invalid_convex_deployment_url_response" });
});

it("revokes the unique ephemeral grant even when the response body is incomplete", async () => {
  let id: string | undefined;
  const use = vi.fn();
  const request = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (String(url).endsWith("/create_deploy_key")) {
      id = body.name;
      return Response.json({});
    }
    expect(String(url)).toContain("/deployments/example/delete_deploy_key");
    expect(body.id).toBe(id);
    return Response.json({});
  });
  await expect(withConvexEphemeralDeployKey("example", "fixture", ["deployment:deploy"], use, request))
    .rejects.toMatchObject({ code: "invalid_convex_deploy_key_response" });
  expect(id).toMatch(/^mso-runner-/);
  expect(request).toHaveBeenCalledTimes(2);
  expect(use).not.toHaveBeenCalled();
});
