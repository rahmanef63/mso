# Browser-managed service worker updates

The Svelte layout only registers /sw.js. No supported client sends an activation
command. Remove the unused message handler from the shared browser worker so a
message cannot replace cached assets while an old client is still open.

The route test exercises installation and messages with same, foreign and empty
origins. A two-build loopback check in Chromium and WebKit posted messages to
the active and waiting workers. The first build still served its cached icon
with one tab open. Once the last controlled tab closed, the next page used the
second build and only its cache remained. A different origin could not obtain
the registration. These are desktop browser tests.

The worker comparison pins the updated fixture digest. Run
`node scripts/rust-port-compare-worker.mjs` after building both Rust binaries.
Check the default branch inventory for alert 259 after any approved merge.
