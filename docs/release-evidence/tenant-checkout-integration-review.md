# Full checkout integration review

**Review only.** This branch does not apply any new migration, open sales, enable customer payments, or change posted opening balances. Keep both production write gates closed. Do not merge or deploy as an activation shortcut.

## What is integrated

This combines the draft checkout, deposit/returns, and prior-balance changes with the already shipped ordinary receipt design (#250). Ordinary sale links and image exports retain the existing received/total/owing display and compact item quantities. Combined receipts show drinks paid, prior balance paid, and deposit separately. Stacked drafts remain unchanged. The earlier scoped-pilot patch (#236) is deliberately excluded: it targets the writer before the checkout stack and is not a safe overlay.

## Read-only hosted baseline (2026-12-06 UTC)

| Object | Observed | Expected initial input |
|---|---|---|
| Sale writer | `1e01d49aa0b5c6aa6cc48cf1e775441f` | Atomic checkout guard matched |
| Stock-write guard | `ec325e121d412cd968a844e65a675711` | Exact returns guard matched |
| Receipt verifier | `53f2f7d10b24528cc9ea011ffed952df` | Deposit receipt guard matched |

The checked hosted database is PostgreSQL 17. The tenant sales and customer-payment gates were both off. The deposit liability table and atomic deposit checkout RPC were absent. These matches are a preflight of three definitions, not complete hosted parity or permission to deploy. Staged intermediate fingerprints must continue to match after each dependency. A mismatch is a stop condition, never a reason to remove the guard.

## Local verification

`node scripts/test-owner-stock-disposable.mjs` replays repository migrations and executes release candidates and fixtures in an in-process PostgreSQL database. It does not connect to a hosted environment. The rehearsal checks two owners, paused sales and customer payments, split tenders, stale prices and prior balances, lost-response recovery, late-write rollback, partial returns, and a single owner-confirmed refund. Browser checks use synthetic responses, not the in-process database or live data. Neither substitutes for a hosted, end-to-end staging rehearsal.

## Remaining release gates

1. Use a separate, non-production PostgreSQL 17 Supabase environment. Compare prerequisite migrations, function definitions and grants with the hosted baseline, and install the inert candidate SQL there in dependency order with gates OFF. Keep earlier opening-stock changes separate from checkout; do not replay historical DDL or setup fixtures in production.
2. Build and verify a Walnik-only activation and pause path against the integrated writer and both gates. In staging, prove that pausing blocks new writes but still lets staff confirm a sale already saved, and that a second depot remains closed.
3. Run the signed-in flow against that isolated backend on a real Android phone. Check a sale, resumed/retried transaction, matching empties and refund, receipt verification and saved opening stock. Reconcile any physical movements since the opening count; do not re-enter or overwrite verified stock as a shortcut.
4. Review a release/rollback plan before any hosted change. After genuine sales, do not restore a pre-pilot data snapshot to undo code: pause writes, preserve receipts and ledgers, and reconcile before remediation.
