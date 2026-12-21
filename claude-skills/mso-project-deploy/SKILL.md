---
name: mso-project-deploy
description: Deploy through MSO with bounded Vercel, Convex, GitHub and Dokploy operations, project-owned deployment functions, and approval-gated Cloudflare or Hostinger DNS; never request provider secrets in chat.
metadata:
  mso:
    risk: high
    policy: inspect-plan-approve-verify
---

# /mso-project-deploy — provider-aware project deployment

Use this flow when the owner asks MSO Agent to publish, redeploy, attach a domain, or finish infrastructure setup for an application. MSO uses its own private provider store and MCP approval boundary; it has no runtime dependency on another repository.

## Credential boundary

Never ask the user to paste a Dokploy, Cloudflare, Hostinger, GitHub, Convex, or Vercel credential into chat or a command string. Call `mso_infra(action="providers")` first. If a required provider is missing, tell the user exactly which interactive command to run, e.g. `mso provider set dokploy` or `mso provider set cloudflare`, then re-check with `mso_infra(action="doctor")`.

Provider secrets live under MSO's owner-only private state and are loaded server-side. They must not appear in tool arguments, shell argv, logs, git remotes, build args, or generated documentation.

## Deployment flow

1. Start one workflow with `mso_workflow(action="start")` for any multi-step deployment and preserve its id.
2. Resolve the target project with `mso_project(action="list")`, then inspect its package/build/runtime contract and `mso_project(action="capabilities")` before changing infrastructure. Do not guess framework, port, build output, or environment variables.
3. Check providers with `mso_infra(action="providers")`, followed by a live `mso_infra(action="doctor")` for every provider you will use.
4. Prefer bounded infrastructure tools. `mso_infra(action="dokploy.projects")` and `mso_infra(action="dokploy.project_ensure")` are preferred over raw API curl or `mso_terminal(action="execute")`. For Vercel, use `vercel.projects.list` and `vercel.deployments.list` to identify the exact team/project and inspect deployments. A blocked state and its `errorCode` are evidence to investigate team membership or commit author policy. Use `vercel.deployment.logs` for bounded, redacted build events. Redeploy through `vercel.deployment.redeploy` only after reviewing the target and receiving explicit confirmation, then verify the new deployment id and final state. The generic Dokploy surface intentionally stops at project setup; application/compose-specific deployment must use a validated project `.mso/functions.json` via `mso_project(action="function_call")`, or an explicitly approved host operation when no bounded project function exists.
5. For Vercel environment variables, `vercel.env.presence` returns names, targets and plain/sensitive type only. Set public configuration with `vercel.env.upsertPublic` only for `PUBLIC_*` names that do not resemble credentials. Set secrets through `vercel.env.secretSetup`, which opens MSO's private one-time form; the user enters the value there, and MSO sends it to Vercel as `sensitive`. Never request or repeat the value in chat or workflow notes. Use `vercel.domains.list` to inspect domain verification/configuration. DNS stays a separate approval-gated phase.
6. For Convex Cloud, use `convex.teams.list` and `convex.projects.list` with a management connection. Confirm the team before `convex.project.create`. Use `convex.deployKey.create` only when a dedicated deployment credential is needed. Select the returned connection ID for `convex.project.deploy`. Use the management connection for `convex.env.secretSetup` and verify with `convex.env.presence`. On an access error, recheck the deployment name and team.
7. For GitHub, confirm the intended account, repository and branch before `github.issue.create` or `github.pr.create`. Read `github.commit.status` for the exact revision. Use `github.pr.merge` only with explicit merge approval, the reviewed head SHA, and green checks. Resolve blocked deployments at the provider.
8. DNS is always a separate phase after the application target exists and its intended origin is known. For Cloudflare, use `mso_infra(action="cloudflare.dns_upsert")`: it performs only exact per-record POST/PATCH and refuses bulk writes or ambiguous records. Proxying defaults off and must be explicitly requested. For Hostinger, use `mso_infra(action="hostinger.dns_upsert")` only after approval. MSO verifies the current zone for ambiguity/conflicts, then sends exactly one requested name/type RR-set with provider-scoped overwrite semantics; unrelated zone rows never enter the mutation payload.
9. Never derive a public DNS A target from a loopback/local Dokploy API URL. Use an explicit verified public origin/IP from the deployment context.
10. Verify the application directly at its origin before and after DNS, then verify the final HTTPS hostname. Check redirects, health, and the expected app identity rather than treating a generic HTTP 200 as proof.
11. If any step fails, preserve the first concrete error and repair the smallest failing layer. Do not delete/recreate projects, DNS records, or provider state as a first response.
12. Finish the workflow only after runtime and domain verification pass. Cancel the workflow if the deployment is abandoned.

Use `mso_integration(action="execute")` with explicit user, provider, connection, operation, arguments and `confirm: true`. For private forms, pass only the destination metadata. Never include a secret in the arguments. See `docs/INTEGRATIONS.md` for the argument table.

## Extending providers

The provider registry is intentionally modular. New providers must define validated fields, secret classification, a live doctor probe, bounded clients, and tests before they are exposed to the agent. A new provider is not complete merely because a token can be stored.
