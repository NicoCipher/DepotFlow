# Customer change lifecycle rehearsal

This SQL is a release candidate, not a migration. Run with PGlite 0.6.3 available to Node:
`node validation/customer_money_position/lifecycle.test.mjs` from the repo root.
It uses only synthetic data and a disposable PostgreSQL engine. The owner permission
function is represented by a fixture; full signed browser and production-schema
compatibility testing are separate release gates.

The reader shows one informational net position but preserves the underlying gross
debt and change ledgers. It never pays anyone or automatically offsets debts.
One owner confirmation records the full change that has already been handed back.
Older receipts without evidence are held for manual confirmation, not presumed paid
or still owed. Voided sales do not contribute to the payable amount. Direct access
to the event ledger is not granted. The existing checkout writer is not replaced.

Release order: recheck exact live schema and role/grant parity, exercise the signed
normal account UI with two owners and a disposable ledger, verify a successful
paid-confirmation retry and denied cross-depot requests, and approve the exact SQL
and deployment. Do not uninstall the ledger after it records live confirmations;
rollback should hide the UI and stop new confirmations while retaining evidence.
