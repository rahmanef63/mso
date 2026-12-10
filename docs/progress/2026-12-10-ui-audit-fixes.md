# 2026-12-10 UI audit fixes

Combined branch `cursor/ui-audit-fixes-d617` from the three audit worktrees, based on `main` at `f0be2f3e`.

## Data

- `listDir` returns real `size` and `mtime` from `lstat`. A failed stat keeps the name with size 0 and no date. The 1001st entry still rejects with 413 before any stat, so the oversized-directory test stays a budget failure.
- The App Store validator accepts the connected-app contract (`title`, version, publisher, presentation). The live catalog's n8n entry no longer fails the whole list.
- `/api/v1/local-agents` is on the Vite and Rust proxy allowlists.
- The terminal stream sends `: open` and flushes event-stream headers. A stream that errors before `onopen` becomes an error instead of staying on Connecting.
- A failed `systemctl --user` returns Camoufox status `bus: "unavailable"` on GET. It is not reported as a missing unit.
- The 9Router catalog description no longer uses an em dash.

## Layout

- Image Editor rail is the fixed column and the stage takes the leftover width.
- With a preview open and split closed, the file list scrolls and the preview stays in view. Hide dotfiles `aria-pressed` matches the button name.
- Reel inspector fields wrap inside a narrow card.
- Agent Vault's empty state has a Sync Vault button wired to the existing sync.

## Shell

Phone widgets, the Android dock, iOS touch targets, Control Center theme, Memory Graph filters, and the frontend contract counts are recorded in `docs/progress/2026-12-10-ui-shell-consistency.md`.

The Files tab strip stays hidden until a second tab exists. That path already updates from window state.
