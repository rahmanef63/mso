# Rebuilding after a source update

An active-service rebuild skips the fetch and fast-forward. If the source has
already advanced, its UI dependency tree can still be missing a package pinned
by the current lock. The isolated verifier copies that tree before compiling.

The rebuild now uses the same frozen UI install as ship finalization under
the existing update lock. Missing locks and failed installs stop before
staging, promotion or restart. Normal updates and the root install are unchanged.

Run bun run test scripts/ship-finalize.test.ts for the missing package,
stale dependency tree, failed install, missing lock and repeat rebuild cases.
The fixture stops at verification and checks that the revision and tracked
files are unchanged. No service needs to run.
