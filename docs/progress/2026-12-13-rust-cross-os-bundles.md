# Cross-OS desktop bundles

Rust moves from 84.5% to 97.0%. The hybrid program moves from 90.2% to 95.2%.
Svelte stays 94.0%. R3 stays 85% because the live host is still Bun.

Tag `desktop-v2026-12-13-4` (`1cd5dd8d`) finished green on 2026-12-13 for
linux-x86_64, macos-arm64, and windows-x86_64. The run is
https://github.com/rahmanef63/mso/actions/runs/49017423115. Uploaded artifacts,
not expired:

- `mso-desktop-linux-x86_64`, 227,092,453 bytes
- `mso-desktop-macos-arm64`, 7,363,154 bytes
- `mso-desktop-windows-x86_64`, 2,981,385 bytes

The upload step fails when the bundle directory is empty, and each runner
targets its own bundles (`deb,appimage`, `app,dmg`, `nsis`). Bundles are
unsigned. Desktop sources on `main` match that tag; only the workflow's
`RUSTFLAGS` placement changed afterward.

Rust is not 100%. The missing 3.0 points are R3: `mso.service` has not been
switched off Bun. The runbook also keeps the iPhone PWA check on the Svelte
increment, so the program stays 95.2% even after the desktop uploads.
