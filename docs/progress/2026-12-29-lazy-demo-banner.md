# The demo banner loads only in demo mode

After the Svelte 5.63 update, `main` measured 107,859 B gzip against the 107,862 B eager shell
ceiling. PR #599 adds window history code to the shell and CI measured 108,127 B, so
`bundle:check` failed.

`WorkspaceRoot.svelte` imported `DemoBanner` eagerly for every visitor, although it renders only
in demo mode. It is now a dynamic import behind `DEMO_ACTIVE`. The same tree measures 107,694 B.
The budget is unchanged. About 170 B of headroom remains, so the next eager addition will need
another deferral or an explicit budget decision.

Checked in a browser: the banner and its viewport buttons work at 1280 px, the banner shows at
390 px, and a normal visit renders no banner.
