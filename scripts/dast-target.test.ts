import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { requireDastTarget } from "./check-dast-target.mjs";

describe("passive DAST requires an explicit safe target", () => {
  it.each([undefined, "", " ", "not-a-url", "http://scan.example.com", "https://user:secret@scan.example.com", "https://scan.example.com/?token=secret", "https://scan.example.com/#secret", "https://scan.example.com\n", "https://scan.example.com/" + "a".repeat(2048)])("rejects an absent or inappropriate target (%#)", value => {
    expect(() => requireDastTarget(value)).toThrow(/MSO_DAST_URL/);
  });
  it("accepts explicit deployment-owned HTTPS roots and paths without making requests", () => {
    expect(requireDastTarget("https://scan.example.com")).toBe("https://scan.example.com/");
    expect(requireDastTarget("https://scan.example.com:8443/app")).toBe("https://scan.example.com:8443/app");
  });
  it("fails the actual command on missing configuration without echoing secrets", () => {
    for (const value of ["", "https://user:private-value@scan.example.com"]) {
      const result = spawnSync(process.execPath, ["scripts/check-dast-target.mjs"], { encoding: "utf8", env: { ...process.env, MSO_DAST_URL: value } });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("MSO_DAST_URL");
      expect(result.stderr).not.toContain("private-value");
    }
  });
  it("runs the target guard before an unconditional passive scanner with the reviewed alert policy", () => {
    const workflow = readFileSync(".github/workflows/dast.yml", "utf8");
    const guard = workflow.indexOf("run: node scripts/check-dast-target.mjs");
    const scan = workflow.indexOf("uses: zaproxy/action-baseline@");
    expect(guard).toBeGreaterThan(0); expect(scan).toBeGreaterThan(guard);
    const scanEnd = workflow.indexOf("- name: Require only reviewed passive findings");
    const scanStep = workflow.slice(workflow.lastIndexOf("- name: Run passive ZAP baseline"), scanEnd);
    expect(scanStep).not.toMatch(/^\s*if:/m);
    expect(workflow).toContain("MSO_DAST_URL: ${{ vars.MSO_DAST_URL }}");
    expect(workflow).toContain("id: zap");
    expect(workflow).toContain("continue-on-error: true");
    expect(workflow).toContain("fail_action: false");
    expect(workflow).toContain("allow_issue_writing: false");
    expect(workflow).toContain("rules_file_name: security/zap-baseline.conf");
    expect(workflow).toContain("cmd_options: -m 2 -c security/zap-baseline.conf");
    expect(workflow).toContain('run: node scripts/check-zap-report.mjs report_json.json "${{ steps.zap.outcome }}"');
    const rules = readFileSync("security/zap-baseline.conf", "utf8").split("\n").filter(line => line && !line.startsWith("#"));
    expect(rules.map(line => line.split("\t")[0])).toEqual(["10015", "10049", "10055", "10096", "10109", "90004"]);
    expect(rules.every(line => line.split("\t")[1] === "INFO")).toBe(true);
    expect(workflow).not.toContain("-I");
  });
  it("scans only an online target and fails an offline run once the last pass is a week old", () => {
    const workflow = readFileSync(".github/workflows/dast.yml", "utf8");
    expect(workflow).toContain("if: needs.probe.outputs.online == 'true'");
    expect(workflow).toContain("if: needs.probe.outputs.online != 'true'");
    expect(workflow).toContain('if [ "$code" -ne 2 ]; then exit "$code"; fi');
    expect(workflow).toContain("name: ${{ steps.evidence.outputs.marker }}");
    expect(workflow).toContain('node scripts/check-dast-evidence.mjs --marker >> "$GITHUB_OUTPUT"');
    expect(workflow).toContain("run: node scripts/check-dast-evidence.mjs");
    expect(workflow).toContain("DEFAULT_BRANCH: ${{ github.event.repository.default_branch }}");
    const marker = workflow.indexOf("- name: Record a passed reviewed scan");
    expect(marker).toBeGreaterThan(workflow.indexOf("- name: Require only reviewed passive findings"));
    expect(workflow.slice(marker, workflow.indexOf("freshness:"))).not.toMatch(/^\s*if:/m);
  });
  it("exits 2 for a configured but unreachable target", () => {
    const result = spawnSync(process.execPath, ["scripts/check-dast-target.mjs"], { encoding: "utf8", env: { ...process.env, MSO_DAST_URL: "https://127.0.0.1:1/" } });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("does not serve the application");
  });
});
