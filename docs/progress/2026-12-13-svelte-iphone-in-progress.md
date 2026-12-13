# iPhone PWA check stays in progress

Svelte stays 94.0%. Rust stays 100%. The program stays 96.4%.

A desktop browser and a 390px-wide browser both received Cloudflare error
1033 for the public cockpit at 2026-12-13 08:38 WIB. That is a tunnel reachability
failure, not a PWA result. Earlier the same morning the laptop itself returned
`runtime: mso-shell-host` for `/healthz`.

What is already true in the shipped page, from a direct read before the tunnel
error: the manifest says `display: standalone`, the page sets
`apple-mobile-web-app-capable`, `viewport-fit=cover`, and the shell CSS uses
`env(safe-area-inset-*)`.

Home Screen launch, notch safe area on a real phone, login cookie survival
after force-quit, and SSE recovery after iOS backgrounding stay in progress.
They are not counted as done.
