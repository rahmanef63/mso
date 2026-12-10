# 2026-12-11 Migration status is one file

Branch `cursor/migration-status-a76c`.

`docs/MIGRATION-STATUS.md` is the only count of the Svelte and Rust cutover.
README no longer says the default install is a Rust host. `/api/v1` stays;
it is the live host API. Native Rust still answers 6 paths, and only when
the hybrid flags are on. The gate score stays 90.2% because the unfinished
Tauri and live-service gates did not move.
