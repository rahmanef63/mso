# Files mutation admission on Linux

Both `POST /api/v1/fs/mkdir` and `POST /api/v1/fs/write` stay with Bun.
No dispatcher or grant changed. The standalone development server returns
`404 not_ported` with either a reachable or stopped Bun origin. These refusals
give no native coverage credit.

## Reproduce

From a Linux checkout with dependencies installed, use a private umask.

```sh
umask 077
cargo build --locked --manifest-path rust-shell/Cargo.toml -p mso-server --bins
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-server --test file_mutation_boundary
node scripts/rust-port-check-file-writes.mjs
node scripts/rust-port-check-file-admission.mjs
```

Each script creates a synthetic home, owner sessions, private audit logs and
loopback servers. The read scope includes a sibling sentinel outside the
writable root. Snapshots track bytes of the UTF-8 fixtures, inode, permissions,
ownership, timestamps and link destinations without traversing directory links.
Only declared changes and parent directory timestamps are allowed.

## Observed admission and effects

- The first script checks 48 normal Bun cases and two demo denials, 28 audit
  records and 50 Rust refusals. A valid read policy request returns 204.
  Both write policy requests return 403. Rust's listener test also checks
  that a forged policy header does not cause even a connection to Bun.
- The handlers require an owner session, then look up the actor again.
  Unauthenticated, lower-role and demo requests get 401. The cross-site
  fixture gets 403. Validation failures consume quota before returning 400
  without a filesystem audit. Filesystem successes and errors record the
  action, actor and requested path. The tests check that content stays out.
- The second script fills 119 slots with invalid requests per action. Of six
  simultaneous valid requests, one succeeds and five return 429. A second
  owner succeeds. **Another Bun process accepts the same first owner while
  the first process still returns 429.** Both see the same store and roots.
  The denied events record `rate-limited` without a target. The two logs
  contain 30 events including the concurrency checks.
- Repeated and concurrent recursive mkdir succeeds with private directories.
  A file or final link conflict returns 404. Injecting a leaf permission
  failure produces 403 and leaves the newly created parent in place.
- Write requires an existing parent. A final symlink is replaced without
  modifying its target. An escaping parent, traversal into the sibling and
  credential paths are refused. The ordinary endpoint accepts empty text
  and replaces an existing script even with extra draft, conflict, overwrite
  and digest fields. Guarded upload semantics do not apply here.
- The Linux writer uses an exclusive private temporary file, best-effort
  owner and group restoration, ordinary permission bits and rename. A
  directory conflict returns 500. Injected failure just before rename returns
  403 with the old file intact. Both leave no temporary entry. During six
  competing replacements of one executable, sampled reads saw only the
  original or a complete submitted payload with the executable mode intact.
  Sampling does not prove crash durability.

## Requirements for a future port

The privileged limiter in `lib/host/rate-limit.ts` holds separate fixed windows
for `fs.mkdir` and `fs.write` per actor (120 per minute). An independent Rust
bucket would grant extra attempts. The current `lib/host/native-file-grant.ts`
only authorizes reads. Neither paired development protocol binds a mutation
to its final audit outcome.

Keep a single admission authority across listeners, including session changes,
CSRF, quota before parsing and result auditing. A future executor also needs
the write roots, workflow isolation, credential policy, mount checks and
descriptor revalidation used by `lib/host/fs-descriptors.ts`. Reject missing
authority before effects. Never retry through a fallback after a possible
commit. Prove recovery for ambiguous completion and partial mkdir before
routing either method. Until then the installed Bun handlers remain the sole
writers. Removing these checks needs no state rollback.
