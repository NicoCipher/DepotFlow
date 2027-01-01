# Separate outgoing empty crates: atomic proof

This is a disposable database rehearsal, not an installable migration. The
regular writer still owns the drink sale and tender validation. The separate
private receipt binds each physical crate line, the exact split, customer,
business and sale request. Each line records the stock deduction and customer
obligation together under the same transaction. The sale/request lock and
complete receipt make exact retries read-only and reject changed retries.

The rehearsal composes the checked-in split function with a synthetic standard
writer and quantity guard. It proves four types can commit with two tenders,
an invalid fourth row rolls the entire sale and all earlier stock changes
back, different tenants cannot read or write the receipt, and recovery refuses
an incomplete crate receipt even if the sale exists. It does not claim hosted
trigger or signed mobile parity.

Before wiring a public or application entry point:

- Pin and verify the already-installed, owner-scoped stock/obligation trigger.
  Extend only the exact stock and obligation checks, preserving legacy and
  already-enabled single-crate routes and existing label protections.
- Keep the whole outgoing list attached to one reviewed draft; product-packed
  crates and separately issued bare crates have distinct effects. Never
  manufacture a charge, deposit, tender, old-debt payment, or unpaid change.
- Rehearse simultaneous returns and issues against the real writer. The
  candidate records both events independently; only persisted same-type
  returns not held by the sale are included in its stock reconciliation.
- Verify atomic retry/recovery against the exact database writer with two
  authorized tenants, and through signed phone checkout before release.
- Do not put this file in the migration path or install it without separate
  exact approval.

The optional `DEPOTFLOW_TEST_CAPTURED_GUARD` fixture points to a locally retained
definition of the earlier single-crate predicate. The guarded extension refuses
a different fingerprint or a second application. In the disposable rehearsal
it keeps the exact earlier one-crate delta valid, rejects a changed delta, and
allows the new four-crate proof through the same function entry point. This
does not confirm production still has that fingerprint.

## Ordinary payment extension (disposable proof only)

This experiment keeps the same physical crate records, stock and customer
obligations. It does not add a production migration or a public single-payment
entry point. The existing split entry and its full-payment checks remain in
place. The ordinary test-only seam reads the actual saved payment method and
amount; an unpaid sale has no tender and a single payment is not turned into
a split. The fixture tests cash, partial transfer, POS, and pay-later; each
deducts an exact crate and increases the same customer obligation once, with
matching receipt recovery, unchanged replay, stale-stock rollback and denied
cross-owner save/read. The fixture models the ordinary sale writer; it is not
a current hosted schema or signed browser rehearsal. Before application
integration, verify the real existing writer, exact protected receipt/delta
contract, and checkout recovery with current disposable Supabase. Never use
this candidate SQL as a production installation.

Run the actual disposable checkout writer on the existing paused release
reconstruction (never a database connection string):
```sh
DEPOTFLOW_VERIFY_CARRY_ORDINARY=1 node scripts/check-paused-package.mjs
```
The rollback-only fixture checks four eight-bottle sales with actual cash,
partial transfer, POS and unpaid amounts. It verifies the drink stock,
bottle and crate obligations, money still owing, exact retries, stale crate
rollback and owner-scoped recovery on pause. The read-only recovery uses the
existing owner-authorized sale status reader, not the sale-write gate.
This is still a disposable historical release reconstruction and fixture
integration, not hosted schema parity or a signed phone test.

The application integration is capability-based. Ordinary carry-crate selection
uses the existing empty-crate stock picker during the empties step for a named
customer with loose drinks and no required deposit. No assumed crate quantity,
new credentials or separate packing ledger. The ordinary candidate endpoint is
introduced only in this disposable fixture, so deployed checkout remains off
until a separately reviewed release. Split payments retain their prior exact
checks. Receipt readback verifies ordinary cash/transfer/POS/unpaid evidence
without inventing split legs. The signed browser case is required before any
release discussion; deposit-backed carry crates and prior-balance allocation
are separate, currently unsupported combinations.
