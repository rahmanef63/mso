import { describe, expect, it } from "vitest";
import { skillDescription } from "./catalog";

describe("skillDescription front matter", () => {
  it.each([">", ">-", "|", "|-", ">2+"])("reads a block scalar introduced by %s", (indicator) => {
    const md = `---\nname: demo\ndescription: ${indicator}\n  Deploy the app\n  safely.\n\n  Then verify.\nversion: 1\n---\n# Demo\nBody`;
    expect(skillDescription(md)).toBe("Deploy the app safely. Then verify.");
  });

  it("reads CRLF front matter", () => {
    expect(skillDescription("---\r\nname: demo\r\ndescription: \"Deploy the app\"\r\n---\r\n# Demo\r\nBody\r\n")).toBe("Deploy the app");
  });

  it("falls back to the body when a block scalar is empty", () => {
    expect(skillDescription("---\ndescription: >\nname: demo\n---\n# Demo\nBody text")).toBe("Body text");
  });

  it("keeps a plain single line value unchanged", () => {
    expect(skillDescription("---\ndescription: Use > when piping\n---\n# Demo")).toBe("Use > when piping");
  });
});
