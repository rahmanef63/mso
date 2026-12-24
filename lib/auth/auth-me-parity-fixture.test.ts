import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Rust answers GET /api/auth/me in the shell host (docs/RUST-PORT.md) and asks Bun where it
// cannot know. crates/mso-session/tests/parity.rs reads the same file, so a change on either
// side fails until both agree. "rust": "bun" marks a case that Rust passes on; the expected
// answer is always the one Bun gives.
type Case = { name: string; cookie: string; expected: unknown };
const fixture = JSON.parse(
  fs.readFileSync("rust-shell/crates/mso-session/tests/fixtures/auth-me-parity.json", "utf8"),
) as {
  secret: string; now: number; store: unknown; payloads: Record<string, string>; cases: Case[];
  storesRustReads: { name: string; text: string; expected: unknown }[];
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mso-auth-me-parity-"));
const storeFile = path.join(dir, "auth-devices.json");
let read: (cookie: string) => Promise<unknown>;

function sign(payload: string, secret: string) {
  const encoded = Buffer.from(payload).toString("base64url");
  return `${encoded}.${crypto.createHmac("sha256", secret).update(encoded).digest("base64url")}`;
}

function cookieHeader(template: string) {
  return template.replace(/\{(\w+)(?:!(\w+))?\}/g, (_, name: string, damage?: string) => {
    const token = sign(fixture.payloads[name], fixture.secret);
    if (damage === "other") return sign(fixture.payloads[name], `${fixture.secret}-other`);
    if (damage === "swapped") return `${Buffer.from(fixture.payloads.operator).toString("base64url")}.${token.split(".")[1]}`;
    if (damage === "cut") return token.slice(0, -1);
    if (damage === "encoded") return token.replaceAll(".", "%2E");
    return token;
  });
}

beforeAll(async () => {
  vi.stubEnv("OS_DEVICE_STORE", storeFile);
  vi.stubEnv("OS_SESSION_SECRET", fixture.secret);
  vi.stubEnv("NEXT_PUBLIC_OS_DEMO", "0");
  vi.useFakeTimers({ now: fixture.now, toFake: ["Date"] });
  vi.resetModules();
  const { RequestCookies } = await import("@/lib/http/mso-fetch");
  const { readSessionCookiesFromStore, registerSessionCookieReader } = await import("./require-session");
  const { handleGetMe } = await import("@/app/api/auth/me/handler");
  read = async (cookie) => {
    // Headers takes bytes, so a character outside Latin-1 cannot appear here.
    registerSessionCookieReader(() => readSessionCookiesFromStore(new RequestCookies(new Headers({ cookie }))));
    return (await handleGetMe()).json();
  };
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("GET /api/auth/me shared with the Rust port", () => {
  it.each(fixture.cases)("answers $name", async ({ cookie, expected }) => {
    fs.writeFileSync(storeFile, JSON.stringify(fixture.store), { mode: 0o600 });
    expect(await read(cookieHeader(cookie))).toEqual(expected);
  });

  it.each(fixture.storesRustReads)("reads a store with $name", async ({ text, expected }) => {
    fs.writeFileSync(storeFile, text, { mode: 0o600 });
    expect(await read(cookieHeader("__Host-session={owner}"))).toEqual(expected);
  });
});
