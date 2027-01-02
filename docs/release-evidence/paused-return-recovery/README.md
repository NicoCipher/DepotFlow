# Check a saved V2 return without writing it again

**Check same return** looks for the committed exact receipt in both an open and a paused V2 depot. It cannot call the writer. The original authenticated owner, depot, customer, reference, date, exact held counts, stock marker and optional crate credit must all agree. A V2 depot must have an existing explicit enrolment row. A missing or inaccessible receipt remains unresolved.

If new returns are available, the seller can separately choose **Retry same return**. This submits only the original reference and counts through the existing idempotent writer. It never creates a second reference, changes the counts, or turns a paused writer on. A failed retry leaves the pending return intact. New returns, legacy returns and deposit returns use their existing routes.

The browser reads the pending bytes and its existing claim epoch under the existing Web Lock. It only clears the exact unchanged marker after a verified positive reply. A late, absent, wrong or conflicting reply must not clear another tab's pending return. No new browser storage, settings, ledger or role is introduced.

## Database candidate and tests

The existing candidate `candidate-paused-return-receipt.sql` is release evidence, not an automatic migration. Its internal RPC name is retained from the earlier paused-only draft. The new condition requires a real V2 enrolment row, rather than allowing any depot where V2 is absent and excluding open depots. It remains a stable, fixed-search-path private reader behind an authenticated invoker; no table grants, no caller-specified actor and no writer calls.

The in-process native replay compares the staged reader to the independent reference in a read-only transaction. It covers open, paused and missing enrolment, pending/changed/older receipts, foreign actor/depot/customer, revoked and archived access. Run with the established PGlite modules from a repository checkout:

```sh
node docs/release-evidence/paused-return-recovery/rehearse.mjs
```

The optional embedded PostgreSQL separate-connection test remains supported. It uses an isolated loopback cluster, no hosted connection or credentials.

The existing real signed phone test now exercises the actual app caller instead of patching the source at test time: loss before submission, open read-only Check, explicit unchanged retry that commits once, loss of that reply, pause and reload, mismatched body, late body/epoch drift, final exact receipt and stale peer. The PostgREST proof covers open/paused/missing scope and denied writer while paused, with unchanged stock/debt/receipt rows.

Code review, signed CI and distinct approval of the exact database candidate are needed before live use. No real return, production database or permission has changed.
