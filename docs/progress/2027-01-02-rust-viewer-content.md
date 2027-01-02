# Standalone server viewer reads

These GET handlers run in the loopback development server only. See
[development ownership](../MIGRATION-STATUS.md#development-reads-2027-01-02)
for the explicit method ledger. The cockpit and installed dispatcher are unchanged.

| GET path | Bun contract | Native behavior |
| --- | --- | --- |
| `/api/v1/features/[id]/asset/[...path]` | `lib/features/http-service.ts`, `registry.ts`, `package-fs.ts` | Linux package read with viewer session and manifest minimum role. Check entry containment before role and SHA-256 before serving bytes. Preserve MIME, sandbox CSP, version and private cache policy. Demo hides the feature. |
| `/api/v1/stock/search` | `lib/host/stock-service.ts`, `app/api/v1/stock/providers.ts` | Check viewer access before query validation. Use the first query and page values, choose Unsplash only with a nonempty trimmed key, otherwise use anonymous Openverse. Project the same fields and map upstream failures to 502. |
| `/api/auth/account` | `app/api/auth/account/handler.ts`, `lib/auth/account-profile.ts` | Require a session, reject demo, return only validated name and icon metadata with no-store. Only a missing file gets the default profile. Corrupt data returns 500. POST and the separate icon resource stay with Bun. |

## Reproduce on Linux

Run from the checkout with Bun, Node and Cargo. Use the same explicit environment
for both processes when comparing responses. The scripts create private synthetic
homes with test sessions. They do not require credentials, a running installation
or real package assets.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
node scripts/rust-port-compare-feature-asset.mjs
node scripts/rust-port-compare-stock.mjs
node scripts/rust-port-compare-account.mjs
```

The scripts compare status, body bytes, cache and content headers, Allow and
nosniff. They check the native marker, implicit HEAD, demo and unauthorized
cases, and compare synthetic file metadata before and after reads.

- Feature packages cover 35 cases, including malformed paths, role failures,
  symlinks, oversize files, nested paths, integrity errors and response policy.
- Stock search covers 48 router cases with 30 outbound requests to test doubles.
  A Bun preload records synthetic queries and authorization. After Bun exits,
  the Rust test router replays those responses with no Bun origin. Three further
  checks run the standalone binary without a provider request.
- Account metadata covers 34 cases including missing, invalid and unreadable
  stores, UTF-16 limits and preset, library and embedded image validation.
- Each binary comparison checks a session that requires a Bun decision, both
  with the fallback available and with it stopped. Five adjacent method or path
  checks verify the unported response.

## Limits

Use the configured loopback fallback for ambiguous sessions. Linux feature reads
pin directory descriptors and delegate ambiguous directories or unsupported
platforms. Account reads delegate relative overrides, Linux symlinks, conflicting
homes, files over 1 MiB and ambiguous JSON. Unavailable fallback fails closed.

Stock transport allows the two fixed HTTPS endpoints with public DNS addresses
pinned per request and a ten-second deadline. It rejects redirects, proxy use
and payloads over 8 MiB. Provider network behavior beyond the synthetic fixtures
remains unverified. No test uses a real provider key.

## Held in Bun

| GET under `/api/v1/` | Dependency that prevents an independent read |
| --- | --- |
| `federation/status` | Owner-only live polling state in `lib/mcp/federation/batonly-worker.ts`. A second process would report a different worker. |
| `projects/candidates` | Per-device quota before validation, plus index refresh, pruning and disk writes in `lib/host/project-candidate-index.ts`. |
| `sys/slice-resources` | Owner-only process ledger in `lib/resources/ledger.ts` with recent samples, dropped events, in-flight counts and budgets. |
| `sys/ai-usage` | Provider credentials and probes behind a five-minute cache and 15-second refresh cooldown in `lib/host/ai-usage.ts`. |
| `sys/packages` | A process-local allowance of ten requests per actor per minute must be shared across dispatchers. |

`OPTIONS /mcp` still depends on framework error handling and audit events.
To roll back, revert the development handlers, ownership entries, tests and
ledger documentation together. No stored state needs conversion.
