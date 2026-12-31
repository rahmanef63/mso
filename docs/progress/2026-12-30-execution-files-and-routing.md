# 2026-12-30 · Execution bounds, Files and first-turn discovery

## Changes

- Enforce each configured slice's concurrent task ceiling after validation and authorization when resource enforcement is enabled. Counts are per process. Telemetry still includes denied calls. Release on every exit.
- Reserve a streaming A2A slot before creating a task. Release when the request detaches or setup fails. A disconnect after runner handoff detaches the stream without discarding the task.
- Stop dispatching nodes and retries at the 15-minute deadline, including after retry delays. Preserve results of effects already in flight. This is a dispatch deadline.
- Serialize receipt admission per owner and evict only terminal runs. If the store is full of active runs, fail before dispatch. Keep one-shot schedule claims.
- Enumerate the whole authorized directory and reject over 1,000 visible entries before metadata reads. Read up to four pinned children per batch. Recheck the directory, preserve link authorization and filter roots per directory while the credential policy is unchanged. Share the locale-aware numeric collator across searches.
- Refine unambiguous first-turn CLI requests using the available read catalog. Keep tool references, workflows, discovery follow-ups and skill contexts on their existing route. No new provider, runtime dependency, user setting or permission.

## Reproduction

Use the same locked dependencies and Linux machine for both trees. Copy only `scripts/bench-mso-research.mjs` into a clean baseline snapshot of the parent UI revision. In each root run `env -i PATH="$PATH" TZ=UTC bun --no-install --no-env-file scripts/bench-mso-research.mjs`. Save stdout separately. Use the order A, B, B, A with no overlapping benchmarks. A uses the previous Files and router. B uses these changes. The benchmark uses disposable synthetic directories and a scope-filtered tool catalog. It never invokes a provider.

- Per process and size, warm up three times and record 25 full scans plus five sequential search projections per scan. Report nearest-rank p50 and p95 across the two processes. Check order, names, sizes and kinds by hash. Metadata timestamps vary with creation time. Reject 1,001 visible entries with HTTP 413 semantics.
- Evaluate tool selection against 11 eligible requests, one scope-restricted request and four no-tool requests per set. An independent agent supplied the second Indonesian set after the rules were frozen. Measure schema bytes, containment and exact sets separately. For latency use the development sets only, with 10 warm-up passes and 60 measured passes over 32 prompts.
- Use `bun run bench:cognitive --json`, `bun run pr:local` and `bun run pr:security` as separate checks. The offline experiment measures neither end-to-end model quality nor Rust server throughput.

## Pilot observations

The two baseline and two candidate processes agreed on every directory fingerprint. At 1,000 entries, median list time went from 106.06 to 40.64 ms and five filter/sort projections went from 34.43 to 3.11 ms. For 40 entries, CPU p95 moved from 13.84 to 13.92 ms. Small tail differences need more runs.

Required tools were present for 1 to 11 of 11 Indonesian development requests and 3 to 9 of 11 held-out requests. English stayed at 11 of 11. On the independent Indonesian set the colloquial file and browser requests were missed. All four casual prompts there still received fallback schemas. No tools ran. Keep these misses visible in future comparisons. Two processes per arm do not establish a market comparison. Repeat across machines, permission profiles and new held-out phrasing before generalizing.

## CLI catalog correction

The 62-tool pilot above uses a filtered legacy catalog. A separate offline probe then exercised the owner-only /api/v1/agent-tools route. Under the default V3 mode, the GET route returned a browser domain that POST rejected as unknown. The CLI now derives canonical names from the visible actions of the projected registry. It resolves approval against the actual action, while the endpoint recomputes the required scope, checks the owner and CLI session, checks the payload digest for elevated requests and dispatches through the existing authority. Unknown or hidden actions fail closed. Direct legacy calls still respect the deployment's compatibility switch.

The contract test uses a synthetic owner and CLI session. It stubs the last dispatch step. It covers both catalogs, a mixed read request, A2A task status, unknown actions and missing or mismatched approvals. A separate storage test verifies that a full store of running receipts rejects the first write. No host action or external model is needed for these tests.

Compact consumed reads by resolved action. Preserve mutation receipts on the same domain. Show the registered action before approval while keeping the digest bound to the actual domain and input.
