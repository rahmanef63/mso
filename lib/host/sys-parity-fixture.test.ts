import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCpuTimes, parseNetTotals, parsePosixProcesses } from "./sys";

// Rust answers these routes in the shell host (docs/RUST-PORT.md) while Bun still answers
// them without it. crates/mso-server/tests/sys_parity.rs reads the same file, so a change
// on either side fails until both agree.
const fixture = JSON.parse(
  readFileSync("rust-shell/crates/mso-server/tests/fixtures/sys-parity.json", "utf8"),
) as {
  cpu: { stat: string; expected: unknown }[];
  net: { dev: string; expected: unknown }[];
  processes: { ps: string; expected: unknown };
};

describe("host metrics shared with the Rust port", () => {
  it("reads the same CPU times", () => {
    for (const item of fixture.cpu) expect(parseCpuTimes(item.stat)).toEqual(item.expected);
  });

  it("reads the same network totals", () => {
    for (const item of fixture.net) expect(parseNetTotals(item.dev)).toEqual(item.expected);
  });

  it("lists the same processes", () => {
    expect(parsePosixProcesses(fixture.processes.ps)).toEqual(fixture.processes.expected);
  });
});
