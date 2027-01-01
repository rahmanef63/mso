# Owner history reads on the development server

The Linux development server reads GET /api/v1/sys/audit and GET /api/mcp/activity for live owner sessions. No changes to the installed host, writers, Bun modules, UI or cache policy. The branch adds two explicit method pairs to main 0a314efc. Its 15/210 count is independent of other drafts.

The readers pin the default private log directory, refuse links and bound the tail before filtering. The audit reader keeps the action and actor windows separate. Activity projects known fields only. Custom locations, undecidable sessions and records that need Bun normalization or redaction use the existing fallback. If Bun is unavailable those cases fail closed.

Run the existing scripts/rust-port-compare-auth-me.mjs after a locked build of mso-server and mso-shell-host. Use --debug for debug binaries. The isolated fixture adds 28 audit and 27 activity comparisons, including malformed tails and rotation. It checks both routes again after a live role downgrade, revocation and Bun shutdown. No real owner logs or provider services are used.
