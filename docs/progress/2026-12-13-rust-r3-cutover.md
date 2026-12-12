# Production-host R3 cutover

Rust moves from 97.0% to 100%. The hybrid program moves from 95.2% to 96.4%.
Svelte stays 94.0%.

On the laptop checkout `faf88700`, `node scripts/cutover-drill.mjs` passed:
cutover verified, rollback verified, fail-safe fallback verified, temporary
state checksums unchanged, and `upstreamNativeCalls` was 0. `/healthz`
reported `mso-shell-host`. A jailed `.env` read returned 403.

The cockpit hostname `mso.rahmanef.com` now points at `mso-shell-host` on
`127.0.0.1:4174`. That process proxies the API to the existing Bun server on
`127.0.0.1:4005`. Public `/` returned HTTP 200 with a per-request CSP nonce.
Public `/healthz` returned `{"ok":true,"runtime":"mso-shell-host"}`.
`/api/auth/me` through the shell was unauthenticated HTTP 200, the same shape
as the Bun listener. The user unit is
`~/.config/systemd/user/mso-shell-host.service`.

The other tunnel hostnames stay on port 4005. Rollback is the saved
`~/.cloudflared/config.yml.bak-r3-bun` plus a restart of the user tunnel,
and `systemctl --user stop mso-shell-host.service`. `~/.mso` was not modified.

A real-device iPhone PWA check is still open, so increment 5 stays 60%.
