// This exercises the existing project-function runner; it does not create an OAuth grant.
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { projectCapabilities } from "../lib/host/project-function-manifest";
import { runProjectFunction } from "../lib/host/project-function-runner";

const project = fileURLToPath(new URL("../examples/agent-browser-project/", import.meta.url)).replace(/\/$/, "");
describe("opt-in browser demo through the existing project contract", () => {
  it("discovers only the fixed function, without revealing command argv", async () => {
    const c = (await projectCapabilities(project))?.functions;
    expect(c?.valid).toBe(true);
    if (!c?.valid) throw new Error("missing fixture capability");
    expect(c.tools.map(t => t.name)).toEqual(["browse_demo"]);
    expect(c.tools[0]).not.toHaveProperty("command");
  });
  it("rejects a caller-supplied identity before dispatch", async () => {
    await expect(runProjectFunction(project, "browse_demo", { steps:["snapshot"], principal:"synthetic" }))
      .rejects.toThrow("unknown input.principal");
  });
  it("rejects unsupported nested steps in the fixed child before launching any browser", async () => {
    const response = await runProjectFunction(project, "browse_demo", { steps:[{ action:"unknown" }] });
    expect(response.code).toBe(1);expect(response.stderr).toBe("");
    expect(JSON.parse(response.stdout)).toEqual({ok:false,scope:"loopback_demo",error:"invalid_fixture_recipe"});
  }, 35_000);
});
