# DAST survives an offline host; node:test suites join CI

The passive ZAP baseline failed on 4 Dec and 17 Dec because `vars.MSO_DAST_URL`
pointed at a host that was offline when the weekly cron fired. Cloudflare answered
HTTP 530 and the target guard correctly refused to scan an edge error page. The
10 Dec run, made while the host was up, passed with zero unreviewed alerts. The
variable and the ZAP policy were fine; the schedule was not.

`dast.yml` now has three jobs:

- `probe` runs the guard up to three times, a minute apart. Exit 1 (missing or
  unsafe target) still fails at once. Exit 2 (configured but not serving MSO)
  marks the run offline.
- `baseline` runs only when the target is online, with the same unconditional
  scanner, reviewed policy and fail-closed report gate. A passed gate uploads a
  small marker keyed to the normalized target, workflow and review policy.
- `freshness` runs only when the target is offline. It stays green while a
  reviewed scan has passed in the last 7 days and fails once that evidence is
  older or absent. Only unexpired markers from successful scheduled or
  manually dispatched DAST runs on this repository's default branch count.
  Redirects, authentication failures and unexpected HTTP statuses fail immediately. An offline run is never counted as a scan.

The cron moves from weekly to every 6 hours so a run lands while the host is up.

`bun run check` now includes `bun run test:node`, which runs every
`scripts/**/*.test.mjs` with `node --test`. Vitest only collects `*.test.ts`, so
the 33 Orca lifecycle suites and `check-desktop-bundle.test.mjs` (183 tests) had
never run in CI. They pass unchanged. They are the behaviour contract for the
Orca lifecycle, so a later Rust port of `scripts/orca/` can be checked against
them before the JavaScript is removed.
