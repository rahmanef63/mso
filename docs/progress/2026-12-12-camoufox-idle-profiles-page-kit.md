# 2026-12-12 Camoufox idle stop, named profiles and an agent page kit

A review of OpenBot's browser subsystem (Electron `WebContentsView` + raw CDP + an MV3
`chrome.debugger` extension) found that its value for MSO is the agent-side patterns, not
the runtime. Electron would replace the Gecko engine Camoufox exists for, and OpenBot's
agent shares the human's profile behind software guards, which MSO's human/agent profile
split forbids. OpenBot is PolyForm Noncommercial; nothing was copied, only the ideas below.

- **Idle stop.** `scripts/camoufox-vnc-service` now stops the session after
  `CAMOUFOX_IDLE_STOP_SEC` (default 1800, `0` off) with no established connection on the
  loopback websockify port. The watcher lives in `scripts/lib/camoufox-session.sh`; it
  signals the launcher, whose TERM trap exits 0, so the unit ends `inactive`, not `failed`.
  Without `ss`, or when `ss` errors, it keeps the session to its `RuntimeMaxSec` lease.
- **Named profiles.** `CAMOUFOX_PROFILE_NAME` selects a sibling profile with its own
  snapshot generations. The default name keeps the original paths, so existing installs
  see no change. Names are restricted to `[a-z0-9_-]`, up to 32 characters, because they
  become path segments next to live login profiles. Selection is a host unit setting;
  no API or agent tool can switch it.
- **Page kit.** `claude-skills/mso-camoufox/scripts/page-kit.mjs` gives disposable
  `camoufox-browse` runs a settle wait (XHR/fetch plus visible skeleton/`aria-busy`
  placeholders), challenge classification (`clear`/`checking`/`needs-user`/`blocked`, with
  a stuck interstitial escalated to the user), a reject-only cookie-banner click, and diff
  re-reads of accessibility snapshots. It reads the page only; it does not patch it.

Not done: a companion Chrome extension driving the user's own tabs. It is a new privileged
surface (a `debugger` permission over real logged-in tabs) and needs its own design and
approval model before any code.
