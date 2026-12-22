# Vault cipher upgrade to chacha20poly1305 0.11

Replaces the automated bump in PR #567, which failed clippy on the deprecated
`from_slice` nonce conversion.

- **Key wiping became opt-in.** Release 0.10 always cleared the cipher key from
  memory on drop. Release 0.11 does so only with its `zeroize` feature, and we
  build with `default-features = false`, so the plain bump dropped the wipe with
  no failing test. The feature is now on, and a unit test stops compiling if it
  is turned off.
- **The on-disk format did not change.** A record written by 0.10 is a committed
  fixture, and the vault tests decrypt it with the current cipher.
