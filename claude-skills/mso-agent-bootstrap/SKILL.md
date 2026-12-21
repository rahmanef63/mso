---
name: mso-agent-bootstrap
description: "Use this when connecting to MSO via MCP (ChatGPT, Cursor, Grok, or other clients), when an agent needs the first-call orientation sequence, or when checking capability parity across Alfa, CLI, and MCP before mutating the host."
metadata:
  mso:
    risk: low
    policy: orient-then-act
---

# /mso-agent-bootstrap — first-call map for every AI surface

MSO is one capability kernel with several presentations. ChatGPT, Cursor, the terminal
`mso` agent, and Alfa-via-gateway all reach the same maximal host power. Compact
schemas, `dot.case` Alfa names, and catalog-first terminal packs are presentation,
not missing features.

## Trigger and boundaries

- **Use when:** starting an MCP session, teaching an agent how MSO works, or choosing
  the first tools before a mutation.
- **Do not use when:** a narrower official skill already matches (deploy, repo-work,
  camoufox, integrations) and you already know the map.
- **Required context:** token scope (`read`/`write`/`exec`) and whether the project
  id/path is already known.

Use exact tool and skill IDs when known. A search decision of `ambiguous` or `none`
requires clarification before acting. Honor `read-only` across follow-up steps.
Read prerequisite guides in order and validate each listed check. A guide or
previous successful workflow cannot grant permission to act.

## Fast route

1. `mso_skill(action="search")` query `mso-agent-bootstrap`, or `mso_skill(action="read")` this id. ChatGPT may
   already have the published copy; still prefer the live catalog when unsure.
2. `mso_project(action="list")` if the project is unresolved. Honor `scan.truncated`.
3. `mso_workflow(action="start")` once for multi-step work; pass exact `workflow_id` thereafter.
   Skip this on a read token. Do not call `mso_skill(action="search")` immediately before startup
   for the same task.
   If the user is continuing work from a dead/overlong conversation and did not
   provide a session id, call `mso_session(action="resume")` with the project when known.
   It auto-selects the newest relevant unfinished workflow/session and returns a
   safe continuation recipe. Never ask the user to hunt for an MSO session id
   unless recovery is genuinely ambiguous or no matching durable state exists.
4. Project MCP: `mso_project(action="capabilities")` → `mso_mcp(action="tools")` → `mso_mcp(action="call")`.
   Never fuse discover and call. Never copy project tool names into the global catalog.
5. Credentials: `mso_integration(action="query")` → private setup/verify → `mso_integration(action="execute")`.
   Never put secrets in chat or tool arguments.
6. Prefer `mso_workflow(action="pipeline.read")` and bounded reads such as `mso_terminal(action="read")` and `mso_system(action="vps_status")` before `mso_terminal(action="execute")`.
7. Mutate infra only through bounded tools with `confirm`. Doctor/health first.

Then verify and `mso_workflow(action="finish")`, or `mso_workflow(action="cancel")`.

## Surface tips

| Surface | Entry tip |
|---|---|
| ChatGPT MCP | Published skill + compact `tools/list`. Follow `initialize.instructions`. Page tools are UI, not extra power. |
| Cursor / Grok MCP | Full schemas. Same sequence. `initialize.instructions` is the prefill. |
| Terminal `mso` agent | Catalog-first packs already pick maximal tools. `/skill mso-agent-bootstrap` if you need the map. Do not `mso_skill(action="search")` when the needed tool is visible. |
| Alfa via gateway | Same MCP server as Cursor. Use this sequence. |
| Alfa in-shell | `dot.case` host tools + owner UI. MCP-only tools are identity boundaries, not holes. |

## Tool routing

| Need | Preferred | Avoid |
|---|---|---|
| Orientation | this skill, then `mso_workflow(action="start")` | jumping to `mso_terminal(action="execute")` |
| One read | bounded read / `mso_workflow(action="pipeline.read")` | shell for a single file |
| Project MCP | capabilities → tools → call | inventing global tool names |
| Credentials | `mso_integration(action="query")` then private setup | pasting keys into chat |
| Infra change | bounded provider tool + confirm | raw `systemctl` / secret env |
| Long build | `mso_terminal(action="job.start")` + status | blocking `mso_terminal(action="execute")` |

## Hard constraints

Do not hide ChatGPT tools to compress context. Do not fuse project MCP discover/call.
Do not put secrets in args. Keep `read < write < exec`. Reusing an index or recipe
does not skip auth.

Full matrix: [`docs/AGENT-BOOTSTRAP.md`](../../docs/AGENT-BOOTSTRAP.md).

## Verification contract

- **Expected state:** the agent can name the next bounded tool for the task.
- **Targeted checks:** scope matches the tool; `workflow_id` is exact when required.
- **Runtime proof:** live `GET /mcp` toolset and a real call through the chosen path.
- **Visual proof:** `mso_browser(action="capture")` only when UI actually changed.
- **Diff boundary:** no unrelated refactors; no credential values in traces.

## Failure and rollback

Stop when project identity or scope is ambiguous. Preserve the first error. Never
force-push, dump `~/.mso`, or treat a zero exit as proof.

## Recipe memory

Save redacted steps only. Never persist file bodies, tokens, cookies, or secret-bearing
argv. A failed run is evidence, not a replacement for a verified recipe.
