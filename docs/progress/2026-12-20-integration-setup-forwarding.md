# Keep private setup intact through the Rust shell

The browser sent a new short-lived setup bearer on **Verify & save**.
The Rust shell removed it, so Bun returned `setup_expired_or_invalid`
before any Cloudflare request. A local Chromium run against the original
shell and a fixture owner reproduced the 401. A normal snapshot loaded
with 200 in that same run.

Only `POST /api/integrations/setup` accepts the setup bearer format.
Duplicate authorization headers fail closed. Browser CSRF checks, the
16 KiB body limit, and Bun's origin, expiry, attempt, single-use and
connection revision checks still apply. Setup does not opt into machine
protocol response headers. The owner endpoint that issues grants and
the snapshot endpoint remain cookie-authenticated.

The registry now offers the official Cloudflare API MCP endpoint as a
client-owned OAuth route. Direct DNS setup still verifies a user API
token. The new [connection example](../INTEGRATIONS.md#connect-cloudflare)
contains only the public URL. Public MSO tool schemas and scopes stay the same.

## Verification

- Loopback tests cover schema, save, malformed and duplicate credentials,
  neighboring APIs, CSRF and private responses.
- Catalog fixtures cover 25 private forms and 14 external or OAuth methods
  across 21 providers. They use synthetic values and provider stubs.
  Cloudflare exercises its verification and zone-list adapter against
  simulated HTTP responses. A seeded property test mutates setup bearers.
- Chromium exercised the standalone page through Rust and Bun at 1380
  and 390 pixels, plus the fragment handoff. The save succeeded and a
  replay returned 401 without another provider request. Cloudflare's
  Provider MCP instructions opened without requesting credentials.

The owner must update the Rust shell and Bun together. Verify the
running binary with `mso update status` and open a fresh form after the
update. These checks did not exercise production credentials or OAuth.
