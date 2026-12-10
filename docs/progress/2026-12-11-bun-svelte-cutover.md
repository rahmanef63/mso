# Bun server, no Next request types

The host API no longer imports `next/server` or `next/headers`. Route handlers use
`MsoRequest` and `MsoResponse` from `lib/http/mso-fetch.ts`. The per-request cookie
store is `lib/http/request-headers.ts`.

`export const runtime` and `export const dynamic` are gone from `app/**/route.ts`.
The router never read them. `/* turbopackIgnore */` markers are gone with them.
`bun --conditions=react-server` is gone from the domain CLI. Nothing in the
installed tree publishes a `react-server` export.

The production unit starts `bun scripts/server.mjs`. `MSO_RUNTIME` defaults to
`bun`. The old value `next` selects that same Bun server. Rust remains opt-in
with `MSO_RUNTIME=hybrid`.

Node stays for the `tsc`, `eslint`, and `vitest` shebangs, and for the `node-pty`
ABI. The locked node-gyp cache in `scripts/install/node-gyp.sh` is the one
installer step that still calls `npm ci`. Host file search still skips `.next`
and `.pnpm-store` because those names belong to other projects on the machine.
`NEXT_PUBLIC_*` environment names are still read so an existing `.env.local`
keeps working.
