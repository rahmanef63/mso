# "security store is busy" now says what happened

Issue #573 reported that `workflow_start` and a read-only shell command both failed with
`security store is busy; retry the operation`, while status and file reads worked.

- **What those two share.** Both prepare the session's artifact folder first, which takes that session's
  manifest lock. File and browser status reads do not. So the refusal came before the command, but the
  message could not say so. Which process held the lock on that installation is still unknown.
- **The outcome is explicit.** `not_started` is claimed only where the wait is marked as happening before
  the requested work (`storePreflight`). A refusal inside a write is `unknown` and never retryable.
- **A crashed recovery guard is named.** It is still never broken automatically, but it is no longer
  described as something to retry.
- **MCP session lookup** used to turn a busy store into a plain 500. It now answers with a JSON-RPC
  error, status 503 and `Retry-After`.
