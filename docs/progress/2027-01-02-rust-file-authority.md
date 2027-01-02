# One-use Files admission experiment

The [Bun comparison](2027-01-02-rust-file-mutations.md) showed that adding
another process with its own quota gives an owner more write attempts. Keep
both Files POSTs in Bun. This experiment models one authority serializing all
callers and owning the effect. It is compiled only as a GNU/Linux integration
test. It adds no listener, feature flag, runtime imports or grants.

Run from the checkout with the locked workspace dependencies.

```sh
umask 077
cargo test --locked --manifest-path rust-shell/Cargo.toml -p mso-server --test file_authority
```

## Scope and trust

The test creates a fresh private directory, its own journal and a pinned
child directory. Synthetic actor, epoch and clock are trusted test inputs.
Only two simulated owners and same-origin POSTs pass admission. The proof
uses the existing Rust CSRF and sensitive-path checks, ring HMAC verification
and nix descriptor operations. Three literal basenames under one pinned root
are eligible for creation. The executor accepts one mkdir or a write of at
most 4096 bytes. It never overwrites. No real session, path, audit log or
host policy is loaded.

## Evidence and invariants

1. Exclusive journal creation elects one issuer. Eight concurrent attempts
   produced one winner. The issuer serializes all state changes. Request IDs
   are unique across both actors and actions for that session. A full table
   of 256 IDs fails closed without eviction.
2. The issuer charges a fixed window before validating the intent. The key
   is actor plus action, with 120 slots and an inclusive 60,000 ms boundary.
   After 119 invalid attempts, one of eight concurrent callers obtained a
   grant. A different owner and action retained separate budgets. Expiry
   did not refund the charge. No grant becomes usable before its admission
   receipt is synced. Any failed append seals the issuer, so no caller can
   spend a partially recorded decision.
3. A per-issuer HMAC authenticates the ID. The private table binds that ID
   to the exact actor, epoch, operation, target, payload and one-second
   deadline. The claimant cannot resubmit a target or content. A wrong
   issuer, ID or actor cannot spend the grant. Expiry and epoch changes
   prevent execution. Eight simultaneous claims yielded one execution.
4. The issuer consumes the grant and verifies the pinned directory identity.
   It syncs a Started record before attempting the effect. Creation uses
   mkdirat or exclusive 0600 staging with file sync and renameat2 NOREPLACE.
   A successful result requires directory sync and a synced Created receipt.
   Existing entries, including dangling links, produced Conflict and stayed
   intact. A conflicting stage was left untouched. The journal records only
   ID, test time, actor, action, allowed basename or dash, and state.
5. Lost replies can be checked by receipt inside the same authority. Torn
   admission, start or outcome records stop further work. A journal or
   existing root cannot be reopened for writes by a new issuer. Child
   processes exiting without Rust destructors on either side of the effect
   left the same Started record. Only one had created the file. Treat this
   state as indeterminate and never retry, including via fallback.

## Decision before any routing change

Atomic admission here means serialized publication or permanent refusal
within a disposable session. The quota is in memory. The journal and
filesystem are separate resources. There is no transaction across both,
automatic recovery, or proof against power loss. The directory identity
check catches prior swaps. A pinned descriptor cannot prevent later ancestor
renames or mount changes. The private fixture assumes no hostile local writer.

Bun still owns live role and session checks, CSRF, privileged quota including
its shared eviction policy, write roots, credential and workflow restrictions,
descriptor policy, metadata, recursive creation, replacement, response and
redacted audit. The test ledger is private evidence. Its failure behavior is
stricter than the current best-effort audit. No installed client supplies a
stable mutation ID. An independently retried HTTP request could acquire a
new ID. Before any cutover, decide where one trusted authority durably
assigns and reconciles IDs and outcomes across both dispatchers, including
uncertain completion. Preserve the ordinary write and partial mkdir contracts
and verify that decision against the real Bun authority in isolation.

## Read-only reconciliation

The same test command now also runs a recovery reader after the writer
process exits. Recovery can confirm a recorded result. It cannot restore
a grant, resume writing, submit an effect or repair the log.

Before admission, the synthetic coordinator records the random session
directory name, request number and journal device and inode in an exclusive
private index entry. It syncs the entry and directory and retains the
serialized locator across the writer exit. A number alone is insufficient.
Two sessions can use the same number. This locator is local to one private
filesystem. It is neither a bearer credential nor a client API field.

The reader opens the session, index and existing receipt journal read-only,
relative to a held directory descriptor. It rejects links, shared permissions,
a changed journal identity, an inconsistent index, oversized or torn records,
illegal transitions and owner mismatches. It checks the entire journal before
reporting a terminal state. It never consults the destination to infer success.
The original journal format, production stores and grants are unchanged.

| Last trustworthy evidence | Recovery behavior |
| --- | --- |
| Created or Conflict following Issued and Started | Return that recorded outcome on every lookup |
| Explicit refusal, expiry or revocation | Return the recorded refusal |
| Issued only, Started only, torn tail, missing or inconsistent evidence | Return Unknown and keep the session closed |

Writer children exit without destructors at nine stages or outcomes. Both
exits around the effect leave identical Started records. Only the later one
creates the file. The reader returns Unknown in both cases. Each lookup is
repeated and checked against unchanged journal bytes and destination identity,
timestamps and content. The test also substitutes a directory, journal and
reference, crosses session IDs and checks malformed histories. The underlying
storage assumes a private trusted issuer. It provides no protection against
a hostile same-user rewrite, database rollback or power loss.

### Owner decision

Keep Bun as the only writer under today's API. A single trusted dispatcher
can assign an internal ID before execution, own quota and audit, and require
manual reconciliation of Unknown. That preserves today's client contract
but cannot identify a fresh HTTP retry after a lost reply. If independent
client retries must deduplicate across dispatchers, an explicit stable
caller key, binding to the original intent, retention rules and a durable
shared authority are required. That would change the accepted contract.
Even with a key, an unknown external effect requires authoritative outcome
evidence before any retry. Neither option is enabled by this experiment.
