# Mixed payment toward a previous balance

One sale can include several payments for today's drinks and a separate
repayment of an older debt. The existing tender ledger records the allocation
per method, and every positive older-debt leg points to the same immutable
customer payment. There is no second customer payment or new ledger.

The reviewed, versioned full allocation is part of the existing sale request.
The existing checkout and customer payment capabilities both remain required.
The candidate is in `docs/release-evidence/`, **not** in deployed migrations.
The function definition hashes are for the reviewed disposable exact-v5 and
combined-carrier fixtures only. Do not install on an unreviewed hosted schema.
The existing potentially incompatible extra-empties, carry-crate, issued-crate
and optional-deposit combinations remain unavailable for mixed older payments.

The existing native Supabase seed first runs the exact scoped SQL fixture
inside a rolled-back transaction, before replacing fixture identities with
real disposable Auth users. This verifies separate tender amounts, stale
balance conflict, rollback, required custom deposit, both public tokens
and authenticated owner isolation without leaving the candidate installed.

The standalone signed-phone case is executed after the combined-carrier
fixture in the existing disposable Supabase CI rehearsal. It creates an actual
synthetic credit sale, then pays today's drinks with Cash/POS/Transfer and
older debt using Cash/POS. It deliberately loses the save response, checks the
same original sale, checks simultaneous identical committed retries and
rejects a changed allocation. It compares stock, the one repayment record,
both public receipts, owner receipt, PNG, and the owner Records summary.
Further signed cases cover a single method or no payment for today's drinks
while repaying old debt with two methods, and a separate required custom
refundable deposit.
The test is restricted to the established disposable loopback database,
test-owner scope and synthetic test configuration; it never enables the
feature on a hosted depot.

The narrow wrapper translates explicitly named legacy business conflicts from
automatic-retry SQLSTATE 40001 to PT409. Real PostgreSQL serialization
failures still propagate. These conflicts are not an instruction to retry a
new request or bypass saved-receipt checks.

Before a production rollout, independently review the exact live definitions,
permissions, existing checkout composition and signed/native tests; obtain
separate owner approval for database changes. No real sales or customer
records are used in this rehearsal.
