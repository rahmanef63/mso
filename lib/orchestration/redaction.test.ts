import { describe, expect, it } from "vitest";
import { safeMemoryText } from "@/lib/workflow/sanitize";
import { containsLikelySecret, redactText } from "./redaction";

const canary = "Zq7canary9Zq7canary9Zq7";
const pem = ["-----BEGIN", "PRIVATE KEY-----"].join(" ") + `\n${canary}\n`;
const samples = {
  "a bearer header": `curl -H "Authorization: Bearer ${canary}" failed`,
  "a JSON field": `config was {"token":"${canary}"}`,
  "an env assignment": `GITHUB_TOKEN=${canary}`,
  "URL credentials": `postgres://admin:${canary}@db.example.com/app`,
  "a hyphenated provider key": `used ${"s" + "k"}-ant-${canary}`,
  "a private key after a key name": `secret=${pem}${["-----END", "PRIVATE KEY-----"].join(" ")}`,
  "a private key cut off before its end marker": pem,
};

describe.each([["project memory", redactText], ["learned workflow memory", safeMemoryText]] as const)("%s redaction", (_name, redact) => {
  it.each(Object.entries(samples))("removes %s before it is persisted", (_label, text) => {
    expect(redact(text, 4000)).not.toContain(canary);
  });
  it("keeps ordinary prose", () => {
    const text = "Rotate the token after the deploy; password reset works on /login.";
    expect(redact(text, 4000)).toBe(text);
  });
});

it("reports the same shapes as likely secrets", () => {
  for (const text of Object.values(samples)) expect(containsLikelySecret(text)).toBe(true);
  expect(containsLikelySecret("ordinary note about a token rotation")).toBe(false);
});
