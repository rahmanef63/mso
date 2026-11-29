# MSO Settings: minimum upgrade parity

Baseline: known-good Next.js checkpoint `32878c4d`. Svelte/Rust comparison:
`77589db4`, plus the manual updater candidate in this branch. This is a source audit,
not a claim that every journey has passed on a deployed build.

Source status was re-checked against `origin/main` `b37ab6da` after #394, #400 and #409
landed. The updater rows below describe what those PRs merged, not a candidate branch.

| v1 Settings capability | v2 source status | Upgrade acceptance |
| --- | --- | --- |
| Update MSO: local & remote versions, manual check, update/restart, rebuild, outcome and build log | Manual write paths were missing on baseline; restored by #394 using the existing updater. Auto-update & channel already live under System & Storage. Changelog remains under About. | Owner confirms the exact operation; viewers and demo must not be able to start it. Test refusal, polling through a restart, failure, and final build readback with an isolated fixture. Existing CLI recovery stays available. |
| Account name/password and Devices/pairing | Account & Device covers name, avatar, auto-lock and password rotation; Devices stays its own owner-only shell app, not a Settings section. | Paired/Owner access survives; test pairing/revoking a disposable device and password flow on a disposable instance. |
| Appearance, Theme, Quicklinks, AI providers, MCP, Cleanup, About | Corresponding Svelte screens exist. Presence is not verified parity of each action. | Verify preferences persist after reload, integration connection and read-only MCP operation still work, cleanup preview is non-destructive, and build/changelog match. |
| Browser backup import/export | `BrowserBackupCard.svelte` in System & Storage (#400) exports the four keys v2 still reads (`sv:shell`, `mso.shell.accent`, `mso.shell.boldText`, `mso.shell.textSize`). v1 layout, apps, icons, wallpapers, playbooks, agents and automations have no v2 reader and are reported as skipped, not restored. | Round trip still needs a disposable browser profile. Never copy device approval: `mso.device.id` stays denied by name. |
| A2A peers, inbound policy and activity | `A2ASection.svelte` against `/api/v1/a2a` (#409) covers peer registration/removal, inbound tokens, inbound policy and activity rows. | Verify peer list, inbound policy and activity on test fixtures; a merged source path is not deployed-build evidence. |

Do not call v1 parity shipped until the protections, the settings journeys above, and the
upgrade smoke from the previous release pass. On production verify build health and
read-only journeys first; do not exercise a real update, restore or password rotation
as a smoke check.
