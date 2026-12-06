# Held Goldberg stock handoff
This is the first part of the bulk-to-live setup handoff, not an opening or a sales release. The SQL lives outside the deployment migration directory and is installed only in the loopback CI test database, with one fixture depot explicitly opted in. Do not port this as-is to a general launch.

- Reuses the published 12-pocket Goldberg reference, the existing product writer and the exact physical-opening writer. It accepts no quantities, price amounts or catalogue choices from the client. A fresh server snapshot binds the confirmed selection, latest counts, count basis, saved prices and grouped returns. The entire snapshot is rechecked under existing locks. A stale token fails before posting.
- A successful transaction posts one filled-drink opening and saves one same-owner, same-token replay result. The exact original full/loose split, optional cost evidence, other drink drafts and brewery return tallies survive in the receipt. It creates no empty stock or customer ledger entry. A checked brewery total does not identify an operational crate.
- The held setup review and Stock are read-only after posting. Stock reads the owner-scoped inventory row created by the existing writer. An explicit activation hold survives pilot-gate disablement. There is no global sales change, no injected owner sign-off and no checkout bypass.
- Verification covers default-off, wrong owner, stale prices, idempotent retry and side effects with a rollback-only SQL fixture. The signed-in browser fixture attempts the same handoff from two tabs and verifies reload and read-only Stock. Production-like replay and Android acceptance are separate release gates.
- Remaining: confirm operational identities for other crates, model non-returnable cartons/PET without making up crates, decide how grouped returns become operational balances, explicitly authorize any paid-only limited pilot or setup with deferred customer balances, and independently verify checkout/recovery before wiring **Open for sales**.

## Multi-drink rehearsal (not a production writer)
The separate disposable runner checks the entire selected set before touching
Stock. Two synthetic verified drinks in one physical crate type share one crate
row, keep a checked zero, retain the observed brewery return totals without
allocating them, and replay to a single receipt. A forced failure on the second
drink leaves neither drink, crate, opening line, nor receipt. A counted and
priced but unverified product blocks the entire handoff.

### Launch checklist and stop conditions
1. Certify exact operational product, crate, and bottle variants; counting pack
   sizes do not certify operating identity, fit, deposit or interchange.
2. Replace the mandatory crate-ID assumption for non-returnable cartons. Do not
   represent cartons as returnable crates or discard a saved optional price.
3. Preserve the three total counts for complete brewery returns as reconciliation
   evidence. The existing empty stock and obligations ledger needs exact types.
   A grouped count is not a checked zero or automatic proof of each type.
4. Rehearse the whole all-or-nothing opening and the owner confirmation against
   a production-equivalent schema. Customer history intentionally deferred may
   not be attested as checked. No credit/collection or old-balance settlement
   while that data is unreviewed.
5. Verify tenant-scoped checkout, lost-response recovery, cross-tab requests,
   and stop conditions before a launch. A global gate is not a depot-specific
   permission. The existing held release for checkout recovery remains separate.
6. Keep setup and sales behind separate server checks. An owner can use one
   visible action after the checks pass, not a button that reports optimistic
   success while checkout is off. No hosted changes are authorized by this file.

Packaging review: `docs/catalogue-evidence/opening-crate-variants.json` records
two manufacturer-corroborated leads without changing approved catalogue rows.
The offline `scripts/review-crate-evidence.mjs` expects an exact catalogue and
current count/reference export; it cannot approve an SKU, add a crate, or post
stock. Both held writers also bind and recheck physical crate and bottle evidence
before using the existing posting functions, including an in-place correction
at the same catalogue release version.

The [2019 Nigerian Breweries market forum](https://www.nbplc.com/wp-content/uploads/2021/11/Financial_Market_Forum-Transcript_Sept-2019.pdf#page=10)
also described a 45 cl Legend and Tiger bottle format. This is a useful
historical lead, not evidence of the current physical Tiger crate or permission
to mix/settle bottles. It is deliberately absent from the proposed exact
crate evidence until the current identity is verified.

The disposable carton fixture proves 24-unit packs and loose cans with no
physical crate ID, no return obligation and no manufactured loose price. Its
schema and writer changes run in a single rollback-only local transaction.
It does not provide the production app catalogue projection or compose carton,
returnable-drink and grouped empties posting into a production handoff yet.

A blank per-bottle price is a legitimate crate-only offer. The held bulk proof
preserves null, then tests the exact staged product through a rollback-only
checkout. A paid crate with its exact empties succeeds once, a loose sale
without a price fails, and a deposit-required customer's shortage fails
without changing stock or balances. This proves neither deposit collection
nor inherited cross-pocket complete-set swaps. Keep both on the launch checklist.
