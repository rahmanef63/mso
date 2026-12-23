# GitHub publishing from a named connection

The integration can inspect repository write access and publish a reviewed Git
bundle to one new branch. A SHA-256 pin identifies the file, an all-zero old
object ID makes the branch creation conditional, and the API verifies its tip.
The Git credential stays in the provider transport. GitHub diagnostics and
file contents are excluded from receipts.

Pinned draft creation, readiness and merge check the actor, repository and
both commits. The existing dispatcher and MCP operation list share the field
allowlist. No default account, new credential, remote URL input or shell command
is required. See [the publishing steps](../INTEGRATIONS.md#publish-a-reviewed-git-branch)
for limits, retries and separate approvals.

The tests exercise Git's real receive-pack against a temporary bare repository,
including retry, collision and incomplete status responses. Mock API tests cover
the wrong login, insufficient rights, changed refs, cross-repo heads, draft state,
skipped checks and exact merge receipts.
