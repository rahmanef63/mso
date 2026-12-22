import { describe, expect, it } from "vitest";
import { redactText } from "./redact-text";

describe("credentials inside URLs", () => {
  it("redacts a password that has no user name, the usual redis form", () => {
    expect(redactText("connect redis://:hunter2@cache:6379/0")).toBe("connect redis://:[redacted]@cache:6379/0");
  });
  it("keeps the user name and leaves URLs without credentials alone", () => {
    expect(redactText("postgres://app:hunter2@db/main")).toBe("postgres://app:[redacted]@db/main");
    expect(redactText("http://localhost:4005/a@b")).toBe("http://localhost:4005/a@b");
  });
});
