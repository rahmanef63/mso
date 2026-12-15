# MSO release downloads and test evidence

Checked on 15 December 2026 at 18:54 UTC.

## Downloads

**Total downloads are unknown.** The [GitHub releases API](https://api.github.com/repos/rahmanef63/mso/releases) listed two published releases, [v0.3.0](https://github.com/rahmanef63/mso/releases/tag/v0.3.0) and [v0.2.0](https://github.com/rahmanef63/mso/releases/tag/v0.2.0). Neither had an uploaded asset with a download counter. Reporting zero downloads would misrepresent the available data.

To refresh the snapshot, run this read-only GitHub CLI query. Each row shows the tag, uploaded asset count and cumulative downloads across those assets. An empty asset list yields `N/A`.

```sh
gh api --paginate 'repos/rahmanef63/mso/releases?per_page=100' \
  --jq '.[] | select(.draft == false) | [.tag_name, (.assets | length), ([.assets[].download_count] | add // "N/A")] | @tsv'
```

GitHub reports [asset download counts](https://docs.github.com/en/rest/releases/assets#get-a-release-asset) separately from generated source ZIP and tarball links. The query excludes source archives, Git clones and downloads from other hosts. Repeated downloads can count multiple times. These counters cannot establish unique users or successful installations.

## What passed for v0.3.0

[GitHub Actions run 49588123419](https://github.com/rahmanef63/mso/actions/runs/49588123419) passed on 15 December for [commit 7867226](https://github.com/rahmanef63/mso/commit/786722676e8500e7143f068e33e22f9b5f3ed86d), the commit tagged v0.3.0.

- [Unit tests and coverage](https://github.com/rahmanef63/mso/actions/runs/49588123419/job/152697630503) reported **6,192 passing tests in 949 files**. The suite covered 80.03% of statements, 72.4% of branches, 80.93% of functions and 87.73% of lines in its coverage scope.
- [Browser checks](https://github.com/rahmanef63/mso/actions/runs/49588123419/job/152697629577) passed the Svelte journeys and shell matrix.
- [Static checks and build](https://github.com/rahmanef63/mso/actions/runs/49588123419/job/152697630172) passed type checking, lint, dependency audits and production build. The separate scheduled dependency audit skipped this run.
- Native host builds and loopback health checks passed on [macOS](https://github.com/rahmanef63/mso/actions/runs/49588123419/job/152697713656) and [Windows](https://github.com/rahmanef63/mso/actions/runs/49588123419/job/152697713697).

The [default-branch security findings workflow](https://github.com/rahmanef63/mso/actions/runs/49588848162/job/152700247553) also succeeded on that commit. The GitHub integration could not read the individual alert APIs, so no alert count is inferred from the workflow status.

These results apply to the tested revision and environments. The [security policy](../../SECURITY.md) states that MSO has had no third-party security audit. The [assurance guide](../SECURITY-ASSURANCE.md) describes project checks. Neither those checks nor the CI results establish independent certification.

## Local workspace changes after v0.3.0

The [workspace review](2026-12-15-workspace-audit.md) covers a follow-up to the tag. The application code is at `7bf09a7a`. The measurements below used a Linux container and synthetic data.

### Performance and session boundaries

| Area | Observation | How to check |
|---|---|---|
| Login | The old workspace waited for host metrics. With a 1.5 second delay in the test response the new workspace became usable while metrics were still pending. | [Browser fixture](../../frontend/svelte/tests/shell-telemetry.browser.mjs) holds the first stats reply, checks one shared request, simulates a 503 and verifies recovery. |
| Offline demo | A 12 second browser sample went from two real stats requests to none. Each demo still displays local example data. | [Controller tests](../../frontend/svelte/tests/monitor-controller.test.ts) cover demo fetch replacement, subscriptions, cancellation and session rechecks. |
| Linux process list | During the scan Rust keeps at most twice the requested result count, capped at 400 records, then returns up to 200. | [Rust tests](../../rust-shell/crates/mso-shell-core/src/sys_procs.rs) compare the result with sorting 10,000 synthetic rows including ties. This is a bound on record count. Total process RAM depends on the host. |
| Access checks | Rust requires a positive session and role decision from Bun for every native metrics request. A missing authority fails closed. | [Native tests](../../rust-shell/crates/mso-shell-core/tests/native_auth.rs) cover 401, 403 and 503. See the [operator guidance](../CUTOVER-RUNBOOK.md#3-opt-in-stage-r4-native-flags) before enabling flags. |
| Local session | The UI retires private windows and clipboard history on sign-out, rejected session probes and detected changes of device or role. | The browser fixture denies an active session with a clipboard draft open and verifies the signed-out state and removal of the input. |

**Operator guidance** · For v0.3.0, leave both native flags at their disabled defaults and proxy through Bun until both host and API have the new checks. For the follow-up build, keep `--native-fs-root` off on real hosts. Bun continues to authorize filesystem requests and denies the experimental native read path. The synthetic authority in benchmarks is for isolated fixtures only.

### Check results for the local work

| Check | Evidence | Coverage boundary |
|---|---|---|
| Vitest | `VITEST_MAX_WORKERS=2 bun run coverage` passed **6,200 tests in 949 files**. Statements 80.15%, branches 72.52%, functions 81.10% and lines 87.83%. | Coverage is scoped to [configured library sources](../../vitest.config.mts). It excludes Svelte components and Rust. |
| Svelte | `bun run svelte:check` passed 899 tests with zero compiler errors or warnings. | Frontend checks with fixtures. |
| Rust | `cargo test --locked --manifest-path rust-shell/Cargo.toml` passed 94 tests. | Native unit and integration tests on Linux. |
| Workspace | The [capture script](../../frontend/svelte/tests/workspace-review.mjs) recorded 185 visible app bodies. No horizontal overflow at page or app-body level and no uncaught page exceptions were recorded. | Five Chromium profiles at two viewport sizes. Nested scroll areas require visual inspection. |
| Browser | `bun run svelte:e2e` passed in a standalone run, including all 23 window shell checks. `bun run svelte:shells` passed with Chromium and WebKit checks. Media Viewer, Files handoff, update settings, system settings, model picker and shell preferences passed their separate fixtures. | Browser emulation. The keyboard, role-change and clipboard tests use synthetic data. |
| Rust host | The isolated Chromium smoke test passed login, process listing, file fixtures and logout. One run under concurrent load logged an HTTP 401. Two traced reruns and one unmodified rerun passed. | The initial 401 could not be reproduced. Production native file access remains disabled. |
| Dependencies | Strict audits passed for the root and Svelte workspace. | High and critical severity threshold at scan time. |
| Semgrep | The pinned scanner exited successfully with zero findings across 3,744 tracked targets and 265 applicable rules. A follow-up scan of 30 changed JS and TS files ran 79 rules with zero findings. | Local JavaScript, TypeScript and OWASP Top Ten rule snapshots. These rules do not cover all Rust and Svelte logic. |
| ShellCheck | 105 scripts passed the repository's warning-level configuration. | The configured exclusions were SC1090 and SC2034. |
| Layout and contrast | Feature and architecture checks passed. Contrast checks reported zero failures below 4.5 to 1 in 36 presets in light and dark modes. | Sampled theme tokens and styles. No full accessibility certification. |

The local results do not cover remote checks for the follow-up, an independent penetration test, production infrastructure or physical devices.
