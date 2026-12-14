# Carry-crate database staging: review evidence, not a runbook

The carry-crate draft adds an optional way to track a physical crate and a separate refundable deposit. Do not equate safe browser checkout with safe database installation. The feature being off does not prevent install-time locks on ordinary sales, customers, stock and Count tables.

## What was independently rehearsed

- Exact candidate SQL at 6cf357c3824c8991e94083acdd18bb543267a33c plus exactly two ordinary Count recovery prerequisites from 7d5b338b733ed386d3da97887ba3ae7124532f50. Nothing enrolls a depot, moves stock, records a sale/refund, creates a historical refund claim or installs the ordinary refund claim trigger.
- First disposable PostgreSQL 17.12 cluster ran the original artifacts, establishing 25 metadata-only checkpoints including the empty prefix. A second fresh cluster ran the guarded artifacts and matched each checkpoint. These hashes describe the synthetic baseline only and cannot approve a real database. Existing sale, stock, return and receipt tests passed after the install.
- Twenty fault injections held ordinary conflicting table locks. Each per-file no-wait reservation stopped before staging, then succeeded after the holder finished. Idle and total transaction limits released held stock locks. These are local results, not a live latency guarantee.
- The experiment recorded each file and its resulting schema with the commit. A break before commit rolled back both schema and receipt. A lost acknowledgment after commit resumed from the next file. Unjournaled objects, changed hashes, prefix gaps and schema changes halted.
- The Count guard and stock revision hook still affect ordinary operations after installation, even without a pilot. A compatible server version and approved maintenance timing are release gates.

## Review locally, without executing SQL

With the exact candidate and Count source roots available:

    node scripts/verify-packing-stage-review.mjs <candidate-tree-root> <pinned-count-tree-root>

The verifier checks original Git blob bytes, order, the tested per-file lock reservations and bundled synthetic checkpoints. It does not connect to a database and does not generate SQL.

## Decisions kept separate

1. Authorize a targeted read-only production compatibility check: exact version, schema/ACL and installed candidate/ordinary refund state. Do not read customer or financial rows; where necessary obtain only approved aggregate counts. A mismatch is a hold, not a reason to loosen the checks.
2. Review separate exact staging instructions and schedule before any schema change. Require independent expected checkpoints on the approved baseline, file and transaction bounds, and an abort path if ordinary activity is present. No whole-batch lock and no blind retry. Do not run these candidate files directly.
3. Verify the real physical bare-crate reserve, ordinary refund ledger and one-depot enrollment plan separately. An ordinary refund claim trigger takes a table-level lock even with a depot-specific predicate.
4. Authorize app release and pilot activation separately. If paused, stop new issuance and writes first and preserve existing receipts, recovery, debt, return/refund history and the transfer-reference fence. Never test with an actual owner sale.

The existing ordinary Count launch criteria and #403 approval are independent. Do not turn on the broad Count gate.
