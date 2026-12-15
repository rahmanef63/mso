import assert from "node:assert/strict";
import test from "node:test";
import { createDemoFetch } from "../src/lib/demo/demo-adapter.ts";

test("Explorer demo filters reports and scopes preview and download to the selected session", async () => {
  const demo = createDemoFetch(async () => { throw new Error("unexpected network access"); });
  const endpoint = "/api/v1/agent-sessions?view=resources";
  const { resources } = await (await demo(endpoint + "&q=HEALTH&kind=report")).json();
  assert.equal(resources.length, 1);
  const [report] = resources;
  assert.deepEqual((await (await demo(endpoint + "&kind=image")).json()).resources, []);
  const artifact = endpoint + "&artifact=" + report.id;
  const scoped = artifact + "&session=" + report.sessionId;
  const { text } = await (await demo(scoped + "&mode=preview")).json();
  assert.equal(JSON.parse(text).workflow, report.feature);
  assert.equal(await (await demo(scoped)).text(), text);
  assert.equal((await demo(artifact + "&session=other")).status, 404);
});
