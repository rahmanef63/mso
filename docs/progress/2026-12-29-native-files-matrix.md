# Native Files in the Linux shell matrix

The Rust host now serves file listings on Linux. The matrix still requested
the simulated Bun directory `/home/demo`, outside the configured read roots.
The owner request returned HTTP 400. The test now creates a private tree in
the temporary fixture, grants read access only to that directory and verifies
the native response for both owner and viewer. It also checks that the parent
directory stays outside the grant and that a revoked session loses access.
The preview server keeps its simulated paths.

To exercise this path, build `mso-shell-host` with Cargo's release profile
and the committed lockfile, build Svelte and run `bun run svelte:shells`.
Check the Rust deep-link result and the WebKit status in the report.
