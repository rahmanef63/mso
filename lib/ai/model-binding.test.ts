import { describe, expect, it } from "vitest";
import { InvalidModelBindingError, parseModelBinding } from "./model-binding";

describe("parseModelBinding", () => {
  it("treats a missing or empty ref as 'use the configured default'", () => {
    expect(parseModelBinding(undefined)).toBeUndefined();
    expect(parseModelBinding(null)).toBeUndefined();
    expect(parseModelBinding("")).toBeUndefined();
    expect(parseModelBinding("   ")).toBeUndefined();
  });

  it("splits on the first slash so model ids may keep their own", () => {
    expect(parseModelBinding("ollama-cloud/deepseek-v4.1-flash:1017")).toEqual({
      provider: "ollama-cloud",
      model: "deepseek-v4.1-flash:1017",
    });
    expect(parseModelBinding("cx/meta/llama-3[1m]")).toEqual({
      provider: "cx",
      model: "meta/llama-3[1m]",
    });
  });

  it("trims surrounding whitespace from the ref only", () => {
    expect(parseModelBinding("  openai-codex/gpt-5  ")).toEqual({
      provider: "openai-codex",
      model: "gpt-5",
    });
  });

  it("rejects a ref without both halves", () => {
    for (const raw of ["noSlash", "/model", "provider/", "/"]) {
      expect(() => parseModelBinding(raw), raw).toThrow(InvalidModelBindingError);
    }
  });

  it("rejects provider or model characters that cannot be sent", () => {
    for (const raw of [
      "bad provider/model",
      "provider/has space",
      "-leading/provider",
      "provider/-leading",
      "provider/a..b",
      "provider/ünïcode",
    ]) {
      expect(() => parseModelBinding(raw), raw).toThrow(InvalidModelBindingError);
    }
  });

  it("rejects non-string values instead of coercing them", () => {
    for (const raw of [42, true, {}, ["a/b"]]) {
      expect(() => parseModelBinding(raw), String(raw)).toThrow(InvalidModelBindingError);
    }
  });

  it("rejects an oversized model id past the 200 character ceiling", () => {
    expect(() => parseModelBinding(`p/${"a".repeat(200)}`)).not.toThrow();
    expect(() => parseModelBinding(`p/${"a".repeat(201)}`)).toThrow(InvalidModelBindingError);
  });
});
