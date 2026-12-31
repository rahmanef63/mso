# 2026-12-31 · MF-01 integration and routing checks

The integration joins the existing feature work with the native dependency
update in #618. The merge preserves the tree of d7e8de1b. The native tool
uses tar 8.2.3 and the root Bun lock resolves minimatch 11.0.31. The sibling
branch, package constraints outside the update and scanner policy stay intact.

## Ownership

- WindowFrame owns chrome, bounds and pointer gestures. The workspace binds
  focus, Back and path callbacks by window ID. Files owns navigation within a
  directory, search text and semantic file drops. Settings owns its list
  presentations and form layout.
- Four Playwright checks reuse the existing fixture and browser suite. They
  verify independent Files windows on macOS and Windows, then preservation
  of the Files ID and parent navigation after closing Alfa on iOS and Android.
  All four passed on the integration build with synthetic data.
- The first-turn read heuristic is shared by both tool catalogs. It only
  refines existing authorized routes. It separates literal paths from verbs,
  handles browser readiness and leaves mixed commands to the existing router.
  It never dispatches tools or supplies permissions.

## Offline evidence and limits

The focused router, context and API tests passed (91 cases). The repository
cognitive benchmark retained required-tool recall for its fixtures. For a
separate 24-prompt English and Indonesian sample, a read succeeds if the
expected action is available and a conversational turn succeeds if no tool
is proposed. With the read-only catalog and mocked dispatch, V3 improved
from 17 to 20 successful turns and legacy from 10 to 14. Both retained the
expected action on all 12 reads after the change. Lexical fallback can still
suggest unnecessary tools for conversation. This sample was supplied after
the code freeze and has no independently verifiable pre-registration.
These scores do not establish field accuracy or execution success.

Reproduce the committed checks with `bun run bench:cognitive`,
`bun scripts/bench-mso-research.mjs`, `bun run pr:local` and
`bun run pr:security`. Browser tests use emulated surfaces. Native hardware
and exact reference artwork remain outside this evidence.
