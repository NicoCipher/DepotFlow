# Paused V2 return recovery: disposable proof only

The V2 writer must continue to reject both new writes and retries after a depot
is paused. Do not move that gate below the lookup or retry through the legacy
writer. Existing customer return history is not proof of an exact V2 save: it
returns up to 20 receipts to an active depot owner, is not bound to the original
actor and held input, and omits the private V2 stock marker and crate credit
journal. The V2 writer assembles its `stockPostingVersion` and crate allocation
confirmation at response time.

`lookup-fixture.sql` is a session-local, invoker-only test query. It returns
only an exact saved confirmation from the committed V2 stock marker, original
receipt and matching optional crate credit. It requires the original actor to
still be an active owner of the active nonlegacy depot, constrains the same
customer, request, date and canonical held input, and checks that the customer
is not archived. It does not look up live crate/bottle balances to reconstruct
what was agreed, or write, lock or retry any return. An absent, unsaved,
uncommitted, changed, forged, inaccessible or old receipt yields NULL.
**NULL does not mean the return was never sent or saved.** Keep the same pending
request; do not clear it, resubmit it through a different version or create a
second request on a failed check.

## Run without live access

From a repository checkout, use Node 24 with PGlite 0.6.1 already available in
normal Node module resolution, or point `DEPOTFLOW_TEST_PGLITE_MODULE` to the
file URL for that package's entry point. Run:

```sh
node docs/release-evidence/paused-return-recovery/rehearse.mjs
```

For the optional separate-connection assertion, point
`DEPOTFLOW_TEST_EMBEDDED_PG_MODULE` to the file URL for a disposable installation
of embedded-postgres 17.12.0-beta.19 and run the same command. It initializes
its own temporary cluster bound only to 127.0.0.1, uses no hosted connection
string or credentials and removes its cluster on shutdown. The default mode
is in-memory only and cannot establish cross-session visibility.

The harness uses the existing candidate intake, its released PostgreSQL 17
grouping correction, and the exact V2 writer against a minimal synthetic
scope/trigger substrate. V2 writes use the fixture `authenticated` role.
Recovery is evaluated by the fixture harness in a PostgreSQL
`BEGIN READ ONLY` transaction; no web recovery permission is created, implied
or tested. Native coverage includes a write open in one session while a second
session cannot confirm it, a committed save with its reply ignored followed by
a pause, original receipt recovery, denial of a new or repeated write while
paused, exact balance/stock/receipt preservation, and negative cases for absent,
legacy, cross-depot, cross-customer, co-owner, revoked and archived access and
changed quantities, dates, bottle/crate allocations. This is not complete
deployed-schema or PostgREST compatibility evidence.

## Release boundary

No runtime caller, production migration, role grant, hosted probe, entitlement
change, or UI behavior is proposed. An app-callable exact reader would require
separate approval and review of the narrow authenticated execution surface,
role grants, server-authenticated identity, bounded input, revoked/cross-owner
checks through the actual transport, and signed mobile recovery after an
intentionally lost response. Do not add a broad journal-table GRANT, use a
service key as a substitute for owner access, or alter the paused writer.

## Candidate authenticated transport (disposable only)

`candidate-paused-return-receipt.sql` is not an active migration. It adds a
public invoker function backed by a private, fixed-search-path stable reader.
Both have explicit authenticated execution only; no underlying ledger grants,
public definer, caller-supplied actor, writer calls, flags, or app caller. The
reader is deliberately available only when existing V2 writes are unavailable.
It validates the signed user against the original receipt actor and current
owner/customer/depot scope, then compares the original exact held input and
UUID, with bounded JSON and the committed V2 evidence. It returns only the
confirmation UUID/version and, when present, the immutable crate allocation.
It never returns raw receipts, ledger data, or reasons for a miss.

The direct fixture compares this facade against the session-local reference
in a read-only PostgreSQL transaction. The signed disposable checkout loads
the candidate only on loopback, reads its actual saved four-crate return after
pausing the writer, repeats the exact read, and checks wrong/signed-out callers,
a disabled owner with a previously valid session, altered and unknown input,
writer denial and unchanged stock/debt/receipt rows.

A miss or transport error remains unresolved, not permission to retry or clear
the held attempt. No app recovery or rollout is proposed. A future release
needs exact deployed prerequisite/ACL review, separate approval to stage the
reader and signed mobile acceptance against the selected runtime integration.
The disposable transport and overlay evidence alone are not release approval.

## Lost-reply phone evidence (test-only overlay)

The disposable checkout temporarily links a held V2 **Check same return**
to the signed paused read action in its existing localhost Next process.
The overlay aborts outside the exact GitHub/loopback fixture configuration,
fails if the app source anchor drifts, and restores source files on exit.
No changed application source or caller is checked in.

The phone rehearsal drops the real successful save response after checking
the committed stock/debt/receipt facts. After a pause and reload, the original
pending UUID remains. A genuinely mismatched held body returns NULL and stays
pending. A real successful lookup that arrives after another tab replaces the
held body cannot clear that marker or show success. Only a positive exact
match clears the original marker under Web Lock. The old reviewed tab with
storage events suppressed still cannot post. The browser's read and original
writer action IDs must differ; stock, debt and receipt counts cannot change
after the first commit.

This is an isolated candidate wiring proof, not an app release. The deployed
form is unchanged. Selecting an audited runtime integration, checking
production schema/ACL prerequisites, and approval to stage or activate remain
separate.

## Read-only held-return routing contract (disposable only)

No app runtime caller is checked in. The protected fixture overlay takes a
held V2 **Check same return** to the exact authenticated paused-receipt reader.
It never calls the record action or writer, even if the write gate is open.
The reader independently requires an explicit disabled gate row, current
owner/depot/customer scope, the original signed actor, and the exact committed
input and receipt. Missing configuration and a NULL or failed receipt lookup
keep the same request pending.

The browser reuses byte-identical held input and its original UUID under Web
Locks. A delayed result cannot clear a changed marker or claim epoch. The
disposable browser drops the original Save before arrival, checks with both an
open gate and a failing capability, and requires no write, no false success,
and no clearing. A separate one-time signed fixture call then records the same
held input without handing the original browser a response. In the paused
phase, missing configuration, differing input, and stale replies stay held;
only the exact read clears the marker, without ledger changes. This is not UI
retry support for an unsaved operation. It never installs a migration, production
caller, grant, or live configuration.
