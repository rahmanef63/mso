import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listInfraProviderDefinitions } from "./catalog";
import { connectionCatalog } from "./connection-registry";

// The Rust crate mso-integrations (docs/RUST-PORT.md, step 4) keeps this catalog in
// readable TOML files and is tested against this fixture. When this test fails, the
// TypeScript catalog changed: regenerate the fixture with
//   bun scripts/dump-integrations-catalog.ts > rust-shell/crates/mso-integrations/tests/fixtures/connection-catalog.json
// and make the same change in rust-shell/crates/mso-integrations/catalog/.
const FIXTURE = path.join(process.cwd(), "rust-shell/crates/mso-integrations/tests/fixtures/connection-catalog.json");

describe("integrations catalog fixture for the Rust port", () => {
  const previous = process.env.OS_PUBLIC_ORIGIN;
  afterEach(() => {
    if (previous === undefined) delete process.env.OS_PUBLIC_ORIGIN;
    else process.env.OS_PUBLIC_ORIGIN = previous;
  });
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));

  it("matches the provider definitions", () => {
    expect(JSON.parse(JSON.stringify(listInfraProviderDefinitions()))).toEqual(fixture.definitions);
  });

  it("matches the catalog without a public origin", () => {
    delete process.env.OS_PUBLIC_ORIGIN;
    expect(JSON.parse(JSON.stringify(connectionCatalog()))).toEqual(fixture.withoutOrigin);
  });

  it("matches the catalog with a public origin", () => {
    process.env.OS_PUBLIC_ORIGIN = "https://mso.example.test";
    expect(JSON.parse(JSON.stringify(connectionCatalog()))).toEqual(fixture.withOrigin);
  });
});
