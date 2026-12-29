# T3 Code Integration Architecture & Security Contracts

Status: **implemented as a managed application adapter**. No T3 Code source code is copied or
vendored into MSO; MSO owns only the catalog entry, split-origin HTTP/WebSocket proxy, and the
SHA-256-verified lifecycle adapter (`scripts/managed-app-t3`).

Target: `pingdotgg/t3code` `v0.1.11` standalone Linux server (`linux-x64` and `linux-arm64`),
bound to loopback `127.0.0.1:3773` by default.

## 1. Split-origin framing & CSP containment

MSO offers a dedicated managed host and a separate opt-in T3 Connect window.
The parent permits only named HTTPS frame origins. An upstream denying framing
still controls its own document. Use the provided dashboard link or the official
T3 Connect link in a separate tab when the browser refuses an embed.

- The Rust host and managed route preserve upstream X-Frame-Options and tighten
  frame-ancestors. DENY or a disjoint ancestor list prevents framing.
- The managed launch flag forces the bootstrap even for a returning user. The
  short-lived app ticket travels in the fragment, never in the query. Only the
  exact same-origin ticket exchange receives its bearer. The vendor receives no
  cockpit cookies, Authorization header or app ticket from the proxy.
- Rust handles bounded HTTP replies up to 4 MiB including headers. It waits at
  most 10 seconds per idle read and 60 seconds in total for the response.
  This is not an unbounded event-stream transport.
- The optional CAMOUFOX_VIEWER_ORIGIN and N8N_PUBLIC_URL only add their own
  configured HTTPS host to the shell CSP. Application and cookie-scope checks
  still apply. Wildcard and arbitrary runtime registry domains are not granted.
- **WebSocket relay**: `lib/managed-apps/socket-policy.ts` gates upgrades on a live MSO
  authorized device session and continuously re-authorizes open sockets.

## 2. Lifecycle & supply-chain verification

- **Pinned release artifacts**: `security/managed-app-artifacts.env` locks `T3_VERSION`,
  the official GitHub release URLs, and 64-hex SHA-256 checksums for `linux-x64` and
  `linux-arm64`.
- **Installation**: `scripts/managed-app-t3 install` verifies the tarball SHA-256 before
  extraction into `~/.local/share/mso/t3/releases/t3-<version>` and writes the loopback-only
  user systemd unit `~/.config/systemd/user/t3-code.service` (`--host 127.0.0.1 --port 3773
  --base-dir ~/.t3 --no-browser`).
- **Existing local runtime safety**: if an existing T3 Code server is already answering
  `http://127.0.0.1:3773/api/auth/session` while `t3-code.service` is inactive, install keeps
  that live process undisturbed while registering the pinned binary and user unit.
- **Update & uninstall**: `update --yes` reconciles to the pinned release in
  `security/managed-app-artifacts.env`; `uninstall --yes [--dry-run]` removes `t3-code.service`
  and `~/.local/share/mso/t3` while preserving user data in `~/.t3`.

## 3. Roles & operational boundaries

- **Roles**: Viewer is denied. Operator and Owner may open T3 Connect. The managed server requires Owner (`lib/auth/app-access.ts`).
- **T3 authentication**: T3 Code keeps its own authentication/pairing model (`t3 pair`,
  `t3 auth`) behind MSO's managed session gate.
- **DNS / tunnel prerequisite**: embedded iframe access requires routing `t3.<managed-app-host>`
  (for example `t3-mso.example.com`) to the MSO server port with `Host` preserved.

## 4. Svelte shell workspace

An Operator or Owner can open **T3 Code** from the Svelte dock, app launcher, or
command palette. **Open T3 Connect inside MSO** explicitly loads the official
`https://app.t3.codes/` in a sandboxed cross-origin frame. The feature does not
read or transfer credentials, start a server, or select an environment. Use the
existing T3 Connect account to select a previously paired environment. If the
browser or T3 blocks framing or embedded sign-in, use **Open T3 Connect in a new
tab**. A frame being visible is not proof of authentication or pairing.

A separate **Open managed T3 dashboard in a new tab** link appears only when MSO
reports a running managed T3 with a safe HTTPS dashboard URL. This is distinct
from T3 Connect. The managed backend, existing isolation rules, pairing flow,
and DNS/tunnel requirements described above are unchanged.
