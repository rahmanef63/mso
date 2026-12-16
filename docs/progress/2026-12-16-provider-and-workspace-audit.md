# Provider and workspace audit · 2026-12-16

## Providers

- #514 adds eight bounded Vercel operations with team scoping, log filtering and write confirmation.
- #515 adds five Convex and four GitHub operations. The project deployment skill documents how to pin a revision and retain private deployment keys. See [the operation table](../INTEGRATIONS.md).
- #516 improves one-use forms, paste normalization, field hints and error recovery. Credential values stay out of model-visible results.
- Live checks were limited to a disposable Convex deployment. The account token had team scope. Deployment discovery, temporary key generation and removal, a secret write, presence verification and cleanup succeeded. The project creation, deployment CLI, Vercel and GitHub write paths used fixtures.

## Workspace

Store and Extensions share installed state with Settings. Session recovery, terminal tabs, workspaces, device controls, workflow editing, assistant drafts and Studio playback now have focused regression tests. Camoufox status and retry paths use a local fixture. Native services, external provider installs and persistent host changes still need testing on a disposable host.

After a production Svelte build and root dependency installation, run
`cd frontend/svelte && node --experimental-strip-types tests/workspace-review.mjs --axe`.
Add `--compact` to use 320 × 640 phones and 1024 × 768 desktops with opposite color preferences. The command prints a temporary directory with screenshots and a JSON report. It walks the app registry in macOS, Windows, Android, iOS and Dashboard modes with API traffic blocked. It checks overflow, compact mobile targets, clipped buttons, split labels, unnamed buttons, shell persistence and accessibility issues in the active window.

These are Chromium emulations with demo data. Review the manual findings in the report, test keyboard and screen reader workflows, and verify native touch behavior on real phones before making accessibility claims.
