# Convex snapshot workflow in Svelte Integrations

Owners can export a Convex Cloud deployment, prepare an empty destination, submit
with an exact-name confirmation, recover the saved job and verify retained data.
The Svelte panel uses native integrations authorization and transport. No React
panel, browser archive transfer or second credential store is introduced.

The backend preserves the reviewed snapshot safeguards: bounded ZIP/ZIP64 and CRC
validation, deterministic canonical JSON hashes, component and storage inventories,
destination backup plus `requireEmpty`, immutable identity/revision binding,
serialized job transitions, fsynced submission journals and regional deployment
origin validation inside the scoped-key lifecycle. Custom snapshot directories now
inherit the filesystem credential denylist, including canonical aliases.

Window state contains only selections and job references. Loading, owner changes
and component disposal invalidate stale requests. Busy restore actions disable
conflicting source controls. A lost submission response requires a status check;
reload recovers the original source and saved job even when a newer destination
backup exists. No source writes or deployment cutover happen through this panel.

## Design and anti-slop review

The panel follows DESIGN.md's low-energy utility direction and the existing
semantic tokens. Source inventory and destination confirmation form two compact
groups; narrow windows stack them. Existing controls, clear field labels and table
counts keep the workflow readable without decorative assets or additional motion.
Primary emphasis moves from the initial export to the explicit import confirmation.

Anti-slop was applied during implementation. Both themes use shared contrast
tokens; controls have visible keyboard focus and 44px minimum targets. Labels,
deployment names, hashes and grid tracks wrap within narrow windows. Errors explain
recovery without exposing raw provider failures. Tests use synthetic data only.

## Focused evidence

- Nine backend/contract suites: 48 tests passed, including Unicode key ordering,
  delayed-status submission races, fsync failures, regional origins and private paths.
- Frontend transport and DTO tests: 4 passed. Independent QA also passed the
  custom-store filesystem tests (3) and frontend transport tests (4).
- Svelte compiler and production build passed. The build retains existing unrelated
  wallpaper/CSS warnings. Root typecheck, architecture, features and docs checks passed.
- Dedicated browser workflow: 8 cases passed at 320, 390, 768 and 1440px in both
  themes, with populated long-name inventories and 200% text zoom. It covers actual
  Tab/Enter confirmation, occupied destinations, ambiguous submission recovery
  across window reopen and browser reload, status, retention and owner changes.
- Local browser evidence uses available system Chromium. Full repository gates,
  pinned Playwright browser, security scanners and remote CI remain required before
  publishing. This progress note does not claim a deployed feature or a data cutover.
