# Connection actions in the Svelte integrations view

MSO has two integrations screens. The Svelte shell has `frontend/svelte/src/lib/integrations/`.
The standalone page (`/integrations`, `/integrations/manager`, `/integrations/embed`) and the
ChatGPT/Claude widget run a second, older manager that `lib/infra/connection-ui.ts` and its
siblings hold as compressed JavaScript strings. That manager can do more than the Svelte view,
so it cannot be deleted yet. This change starts closing the gap.

Added to the Svelte provider detail, for each named connection:

- Make default, Rename, Copy to another owner (with or without saved credentials) and Share
  as a read-only alias, each with a small inline form.
- Clear credentials, Delete and Unshare, each behind a second press.
- A shared alias shows who shared it and no longer offers credential rotation.
- Server refusals (for example a connection that other owners use through a shared alias) are
  shown in plain words.

`integrations-manage-api.ts` sends exactly the fields `lib/infra/connection-manage.ts` accepts
for each action. Checked with `tests/integrations-manage-api.test.ts` and the browser test
`tests/integrations-connection-actions.browser.mjs` at 390 and 1440 pixels.

## Owner and routing

A second change adds an "Owner and routing" section to the Svelte view: settings for the
owner on screen (set as default, rename, duplicate with or without credentials, delete),
folder routes (route a folder to the owner, optionally pinned to one connection, and remove
a route) and integration variables (name a connection, remove a name). After a rename,
duplicate or delete the console moves to the owner that now holds the work. Checked with
`tests/integrations-owner-routing.browser.mjs` at 390 and 1440 pixels.

## What the old manager still does that the Svelte view does not

| Area | Old manager | Svelte view |
|---|---|---|
| Connection actions | yes | yes, from this change |
| Credential owners: rename, duplicate, set default, delete | yes | yes, "Owner and routing" section |
| Folder to connection routing | yes | yes, "Owner and routing" section |
| Integration variables | yes | yes, "Owner and routing" section |
| Demo logins per project | yes | no |
| Google OAuth bind, consent and disconnect | yes | no |
| Composio hosted authorization | yes | session panel only |
| Project MCP tools | yes | no |
| AI providers and models, OpenAI sign-in, JEV decisions | yes | no |
| Deep links (`?user=&provider=&connection=&section=`) | yes | no |
| JSON transfer | yes | yes |

When every row reads yes, `/integrations`, `/integrations/manager` and `/integrations/embed`
can serve the Svelte build, and the widget can be built from the same components. Then the
compressed browser code in `lib/infra/connection-ui*.ts`, `setup-ui.ts`, `setup-browser.ts`,
`setup-page.ts`, `google-connection-ui.ts`, `portable/ui.ts` and `lib/mcp/ui-*.ts` is deleted.
