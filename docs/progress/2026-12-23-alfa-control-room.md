# AI Alfa chat, assignments and authenticated peer delivery

The existing owner-only `/assistant` entry now uses the v29 conversation layout. The public design reference is [Dots Control Room v29](https://github.com/rahmanef63/dots-control-room/blob/a70c2bb0e6e0ce0fdf9f4f7513cff62a97509552/docs/DESIGN.md). It supplies the interaction design only. MSO provides all runtime data, identity, capabilities and shared theme tokens.

## Existing capabilities and data

- Chat keeps host thread search, restore, rename, delete, per-window Alfa drafts, streaming, stop, retry, Markdown, code copy, model selection and Settings. The composer offers explicit recipients, prompt starters and small UTF-8 text attachments. The owner recipient adds a note to the current chat. A peer can receive only the reviewed message.
- Inspector keeps saved Concept Agent profiles, playbooks, browser access grants, MCP tool scope and agent sessions. Agents and Activity history distinguish this chat from workspace snapshots. They use MSO profile runs, agent sessions, tool results and task receipts. A tool request in the Alfa stream provides no evidence that the tool ran.
- Existing thread records remain readable. New fields are additive. No migration, account change, new service or provider switch is required. Only Alfa messages enter subsequent model requests. Old profile prompts paired with tagged replies are excluded, along with owner notes, assignments and peer traffic. The host retains the transcript under its existing thread policy.
- Assignment completion and step results are counted separately. The sample with two assignments and five reports uses two explicit profile runs and five returned tool results. An unlinked workspace session contributes no reports to the conversation.

## Trust boundary

- The Rust cockpit adds `GET /api/v1/alfa/peers` and a typed `POST` for consented delivery or a receipt-bound task read. It requires a signed owner session and the existing local MSO authority. The server rechecks device, peer, registration revision and an active bound authentication profile. The browser never receives the underlying peer credential.
- A one-message grant expires after five minutes. A duplicate of the same delivery can recover the receipt for thirty minutes. Concurrent calls, payload substitutions, changed bindings and unrelated task IDs fail closed. An uncertain outcome does not trigger automatic resend. Handles stay in memory and expire on restart. A fresh explicit request is a new operation.
- MSO retains authority over the agent runtime, MCP, service integrations, threads, outbound A2A and opt-in inbound A2A. No new public listener or inbound permission is created. The new Rust route is specific to the cockpit host. On other shells peer delivery is unavailable without that route.
- Alfa uses the host SSE stream. Profiles return a result and pending peer tasks offer manual refresh. The existing inbound A2A handler remains separate. There is no background polling, cron, external dashboard, fabricated presence or simulated response in application code.

## Verification and limits

Run `bun run svelte:check`, `bun run svelte:build`, then `cargo test --workspace --locked` and `cargo build --locked -p mso-shell-host` in `rust-shell`. From `frontend/svelte`, run `node tests/assistant-room.browser.mjs` with an optional output directory for screenshots. It runs the compiled Rust host and built Svelte entry against a synthetic loopback upstream. It covers four viewport/theme combinations, multi-turn context, assignment reports, keyboard controls, consent, task refresh, history isolation, replay counts and viewer rejection.

Live model, peer, production and native-device behavior require separate validation. This draft introduces only Rust runtime code and Svelte UI code. It still consumes MSO's existing service APIs, including those served by Bun. JavaScript fixture code is test-only.

The browser journey runs axe against the Alfa region on seven screens in each viewport and theme. The first pass found status text missing from the accessible name of the Inspect button. The regression now checks the status and sender together and verifies that a selected agent reply names the owner as recipient.
