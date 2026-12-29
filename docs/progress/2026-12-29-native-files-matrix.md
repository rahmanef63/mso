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

## Cutover drill with a shared Cargo target

With `CARGO_TARGET_DIR` set, Cargo built the host outside the checkout.
Both the API and CLI drills looked in the default directory and selected
Bun with `missing_rust_binary`. The drill now takes the executable path
from Cargo's locked build output. An explicit binary still takes priority.
Cargo chooses the target directory. A host without Cargo can use a local
prebuilt binary, while an actual build failure stops the drill.
The test covers unrelated artifacts and missing executables. Run
`node --experimental-strip-types --test frontend/svelte/tests/cutover-drill.test.ts`
on Linux with an external Cargo target directory to exercise both real drills.
