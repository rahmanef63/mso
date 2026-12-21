// Writes the TypeScript integrations catalog as JSON, the parity oracle for the Rust
// crate `mso-integrations` (docs/RUST-PORT.md, step 4). Run with:
//   bun scripts/dump-integrations-catalog.ts > rust-shell/crates/mso-integrations/tests/fixtures/connection-catalog.json
// The file holds the provider definitions and two catalogs: one without a public origin
// (Google callback unknown) and one with the placeholder origin https://mso.example.test.
import { listInfraProviderDefinitions } from "../lib/infra/catalog";
import { connectionCatalog } from "../lib/infra/connection-registry";

function catalogWithOrigin(origin: string | undefined) {
  const previous = process.env.OS_PUBLIC_ORIGIN;
  if (origin === undefined) delete process.env.OS_PUBLIC_ORIGIN;
  else process.env.OS_PUBLIC_ORIGIN = origin;
  try {
    return connectionCatalog();
  } finally {
    if (previous === undefined) delete process.env.OS_PUBLIC_ORIGIN;
    else process.env.OS_PUBLIC_ORIGIN = previous;
  }
}

const output = {
  definitions: listInfraProviderDefinitions(),
  withoutOrigin: catalogWithOrigin(undefined),
  withOrigin: catalogWithOrigin("https://mso.example.test"),
};
process.stdout.write(JSON.stringify(output, null, 2) + "\n");
