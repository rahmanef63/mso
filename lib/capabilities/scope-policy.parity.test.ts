import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { configuredCapabilityCeiling } from "./scope-policy";

// Same table as rust-shell/crates/mso-shell-core/src/mcp_policy.rs, so the Bun
// runtime and the Rust port prove one rule until /mcp moves to Rust.
const table = readFileSync(path.join(process.cwd(), "security", "mcp-scope-ceiling.tsv"), "utf8")
  .split("\n")
  .filter(line => !line.startsWith("#") && line.includes("\t"))
  .map(line => {
    const [expected, raw] = [line.slice(0, line.indexOf("\t")), line.slice(line.indexOf("\t") + 1)];
    return { expected, raw: raw === "<unset>" ? undefined : raw };
  });

const original = process.env.OS_MCP_MAX_SCOPE;

describe("OS_MCP_MAX_SCOPE parity table", () => {
  afterEach(() => {
    if (original === undefined) delete process.env.OS_MCP_MAX_SCOPE;
    else process.env.OS_MCP_MAX_SCOPE = original;
  });

  it("has the shared cases", () => {
    expect(table.length).toBeGreaterThanOrEqual(10);
  });

  it.each(table)("maps %j", ({ expected, raw }) => {
    if (raw === undefined) delete process.env.OS_MCP_MAX_SCOPE;
    else process.env.OS_MCP_MAX_SCOPE = raw;
    expect(configuredCapabilityCeiling()).toBe(expected);
  });
});
