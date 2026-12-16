# Desktop controls in Svelte and static delivery in Rust

The [migration inventory](../MIGRATION-STATUS.md) separates source ownership from runtime defaults. Bun still owns API policy, login and the default HTTP process. This change keeps that boundary intact.

## Desktop behavior

- Switch apps through the command palette or hold Ctrl or Command and press the backtick key. Shift reverses direction. Escape cancels. Browser and OS shortcuts can intercept Tab.
- Turn on Hot Corners in the macOS View menu. Pause at the top right for Mission Control, bottom left for search, or bottom right to show the desktop.
- Open Notification Center to check the server and see the latest 50 messages for this session. The history resets on identity or role changes.
- Edit Widgets previews the same data as the desktop cards. The gallery supports seven working widgets and lets users remove unsupported saved entries. Locking the workspace unmounts the gallery.
- Theme presets reuse the Settings picker and the owner write policy. Drift and Starfield are local CSS effects. They default to off, pause while hidden and respect reduced motion. Saved HTML never executes.
- Integrations uses one Svelte provider list across the shell and browser manager. The standalone manager loads a same-origin bundle under its existing nonce policy. The MCP fallback still works without that bundle.

## Verification

Compare against a checkout of the previous UI with `node scripts/ux-parity.mjs --v1 <path>`. Against the source at `f3159e30`, the audit found the seven previously missing component markers. This checks source ownership only. It cannot establish real-device behavior or compatibility with every legacy preference.

Run `bun run svelte:build` and `bun run bundle:check`. In `rust-shell`, run `cargo test --workspace --locked` and `cargo build --release --locked`. In `frontend/svelte`, run `bun run test:rust-host` on Linux with Chromium installed. The smoke test compares decompressed JS and CSS against disk and revalidates both encodings. Native filesystem checks use a temporary fixture. Keep the native filesystem flag off on real hosts.

Rust serves fresh precompressed files within the asset root. Each representation gets its own weak ETag. Single byte ranges apply to uncompressed GETs. HTML stays on the existing nonce and no-store path. Full-build compression measurements include lazy chunks and cannot predict first-load transfer or process memory.
