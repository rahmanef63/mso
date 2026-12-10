# 2026-12-11 Drop the unused server-only marker

The Next `server-only` import resolved to an empty shim. It guarded nothing
after the Next package left. Production modules no longer import it, tests no
longer mock it, and `lib/http/server-only-shim.ts` is deleted.

`AppleSheet` and `AppleSlider` had tests and no caller. They are deleted.
`AppSquircleIcon` stays; Settings and the shell still mount the other Apple
controls.

`/api/v1` and the `next/server` fetch shim stay. Those still serve the host API.
