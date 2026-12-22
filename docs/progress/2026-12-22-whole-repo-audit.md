# Whole-repository audit

One audit split into 20 areas. A fix needed a failing test or a reproduction
before the change. Files listed in `docs/COMPRESSED-CODE.md` keep their layout.

## Why the riskiest fixes exist

- **Stores must not treat damage as "empty".** A corrupt `config.json`, device
  list or preferences file was read as empty and the next save erased provider
  keys, approvals or settings. Writers now refuse and leave the file alone.
- **A detached failure must not end the process.** Provider replies with status
  204, a dead PTY host, a child that exits before reading stdin and a full A2A
  task store each raised an error nobody awaited.
- **Replacing a file replaces its inode.** Saving a script dropped its execute
  bit, and uploading over a private file made it world readable. Mode and owner
  are now carried over.
- **Agent-group Telegram webhooks skipped the secret.** Channels bound to an
  Agent group now need a webhook secret and a default target. Existing channels
  without them refuse messages until the owner sets both.
- **Large uploads need an idle limit, not a total one.** The 30 second total cut
  off honest slow uploads. Ordinary bodies keep 15 seconds in total.
- **Backtracking patterns are a denial of service.** Glob, note-link and credential
  redaction patterns now run in linear time on the server's only thread.
- **A cache must prove which file it read.** A workflow graph write during a read
  cached the old store as current, and the next edit erased graphs.
- **A process id is not an identity.** Ids are reused after a restart, so managed
  app jobs and workflow runs also compare start time or working directory.
- **Listen before the first await.** A worker that ended while its state was being
  stored left the ArtCraft queue waiting forever.
- **A half-written tool call must not run.** A model cut off at its output limit
  could write half a file. Such a turn now stops with a clear message.
- **The interface must not show a value the host refused.** Settings controls fall
  back to the stored value until a save succeeds. The editor and Files ask before
  they replace content that changed or already exists.
- **An app URL can name a file.** A page load of `/editor/a/notes.txt` gets the app;
  a missing script or image stays a plain 404. Bun, Rust and preview share the rule.
- **Uid 0 in a user namespace keeps capabilities.** The Rust sandbox drops them all,
  or a root caller could unmount the credential masks.

## Tests

Every test file gets a private HOME. Before this, `bun run test` could write to
the real `~/.mso` of the account that ran it. Eight files that assumed a
non-root user or a Docker daemon no longer do.
`lib/auth/route-authority.test.ts` calls every route as anonymous, Viewer and
Operator, so a newly exposed route fails until it is listed on purpose.
