# Packing crates on loose drink sales (not live)

A wholesale or retail loose-bottle line can leave the depot inside a reusable physical crate. A buyer taking six each of 33, Goldberg and Trophy may take one physical crate. Do not pretend a whole crate of any one drink was sold. Whole-crate shipment and bottle pricing stay unchanged.

## Current gap

`cratesTakenFor` limits per-drink outgoing crates to whole crates; the depot SQL enforces the same limit independently. The stock trigger currently permits receipts of empty crates linked to sales, not an unproven packing withdrawal. Removing either ceiling or treating a crate loan as a whole drink sale would bypass the business rule and would not safely debit exact on-hand stock.

## Acceptance contract for the eventual checkout writer

- Add one sale-level optional “Packing crates taken” control by the returns decision; default none. Pick the exact physical crate(s) that actually went out. Do not convert 18 bottles to a crate automatically. Some bottles can leave unpacked. Never use any generic full-return brewery pool as a bare crate; it includes complete sets.
- Revalidate exact crate identity and current on-hand stock with the same authenticated depot scope and request ID as the sale. Persist a typed withdrawal separate from drink quantity; stock debit, positive customer crate obligation and immutable receipt link must commit or roll back with the sale. Use a sale-linked packing-loan return, not standard pickup intake: the ordinary scoped intake logs bare crates but does not restore those exact crates and close a no-deposit packing loan. One return event must restore exact stock and clear one outstanding obligation irrespective of deposit. If a deposit was paid, link eligibility to the original exact asset and snapshot, not a second stock intake.
- Existing customer terms decide whether a separately itemized refundable **crate-only** deposit is mandatory. A recorded packing crate does not imply a deposit was collected and never silently creates drink debt or a crate-and-bottles deposit. Keep existing independent bottle obligations unchanged. Retain the current anonymous walk-in restriction until there is an authorized returnable-holder path; if a crate or deposit needs tracking, identify or add the customer without leaving the sale.
- Persist/recover same request and quote, reject stale stock or rate without posting anything; verify different packing counts cannot replay an old receipt. No balance or stock backfill. Record which exact crate left and the optional deposit separately in Records and receipt. Add exact-schema and Android fixtures for no deposit, required crate-only deposit, later return, two-depot isolation, insufficient stock and lost-response retry.

This is an unreleased candidate. It includes staged SQL for an atomic sale and physical movement, sale-linked returns, and separately recorded refunds; none is a production migration. A return establishes refund eligibility from the original issue and does not itself pay the customer. Review the application, database staging, and site activation as distinct changes.

## Integration boundary verified on #399 production source

The scoped checkout currently dispatches four distinct named-sale RPC paths (ordinary, deposit, split tender and previous balance) plus anonymous walk-in. Keep each existing verified payment path and put any packing stock debit inside the same transaction as its sale and durable request; a follow-up client write can fail after payment and must not ship. Compare the packing request against the immutable original sale payload before fresh stock/rate validation; successful checkout itself reduces availability. Canonical packing snapshots omit live available counts and retain exact crate IDs, quantities and per-crate deposit amounts. Collection must be explicit. An absent rate cannot silently become a paid deposit; a named loan can have no charge only where owner terms permit.

The stock table has exact per-depot crate IDs, but it is used for both physical crate counts and receiving exact complete sets. A positive count alone is not proof of verified bare inventory. Keep brewery return pools out of packing selections, and do not expose typed stock to the new writer until the bare-availability source is proven. The existing sale empty-stock trigger's inbound return proof must not be reused for an outbound movement; the eventual writer needs a sale-linked private movement proof for the exact negative delta.

## Isolated packing ledger candidate

The private candidate now moves a verified bare crate out once for a named sale and restores it once for a recorded return. It supports partial returns and keeps the original per-crate deposit: the return reports refund eligibility, not a transfer of money. These routines are not granted to any API role. The companion test (`node scripts/test-packing-crate-ledger.mjs` with PGlite installed) uses only disposable data, checking repeated requests, changed payloads, shortages, wrong depot/customer, deposit and no-deposit returns, and transaction rollback.

This is not a release migration. There is intentionally no initializer copying aggregate typed counts into bare stock. Before exposing anything, implement an audited, atomic way to establish bare stock without counting it in both buckets; reflect both buckets consistently on Stock. Bind issue to checkout's complete immutable payload and exact authorization, include returned obligations in the customer account and receipt, and integrate correctly with deposits. Use a full disposable migration replay and concurrent checkout/returns before enabling any callers.

### Don't count the same crate twice

If a physical review proves a bare crate is already included in typed stock, move it from typed stock into packing stock in one transaction. The private candidate spends against the exact reviewed typed count and journals the review ID; a duplicate review returns the existing result, and a stale count stops without changing either stock. The disposable single-session test proves both orderings: purchase first, and reclassification first. A two-session PostgreSQL 17 fixture now proves row-lock contention in both arrival orders using a minimal stock schema. A full-schema test against the hosted-shaped purchase writer and scope trigger is still required. The candidate remains invoker-only with no API grants and does not change any existing stock scope trigger.

If an opening reserve item was never posted, do not subtract from a different typed row. The existing owner-reviewed opening handoff and bare-crate reconciliation establish provenance and one-time source IDs. Integrate with one shared consumption record before letting either destination post an unlinked reserve. Ambiguous or already-consumed sources must stay unavailable. Neither an old receipt nor a positive crate count alone verifies available bare stock.

Run the lock fixture with `node scripts/test-packing-crate-race.mjs` and locally installed `embedded-postgres@17.12.0-beta.19`. It creates a temporary loopback server and confirms actual lock contention before permitting either transaction to finish; it does not accept an external database URL.

### Keep the issued receipt stable

The scoped packing receipt lines now read the originally issued quantity, crate name and crate-only deposit from the loan snapshot. Renaming the stock type or returning the crate does not change the issued lines. No packing loan produces an empty list, not a change to the existing drink receipt. Neither the private routine nor the ledger is exposed to API roles. The future receipt route must place these lines alongside, not inside, drink charges, after authorizing the exact sale.

### Return the original loan from the existing customer account

The private account query returns only still-owed packing crates. It keeps the
exact customer scope, sale/type identity, and original amount held per crate;
it does not turn a deposit into money owed. A partial return decrements the
outstanding count. A fully returned crate disappears from the owed list
without changing the original receipt. Use the existing crate balance card
and breakdown rather than adding a second balance row. The application reader
must authorize the account and count this independent balance once, not
mirror it into ordinary crate debt.

### Transaction proof for ordinary no-deposit packing

The private wrapper reuses the ordinary named sale writer instead of posting a
second browser request. It shares the existing sale request lock, stores the
exact canonical packing selection, and uses saved sale-item quantities so
half-crates can be packed. If the crate cannot be issued, the original drinks
sale rolls back. Same-request replay verifies both the original sale and
packing selection; a posted ordinary sale cannot be retrofitted.

The miniature test uses a stand-in drinks sale writer. This is **not** the
released checkout entry point. Before UI or deployment, run the full signed
depot checkout fixture on the real schema, bind the no-deposit decision to
owner terms, make lost-response recovery show the original packing lines, and
add paid deposits through the existing tender/liability transaction.


### Separate refund-reference stage and enrollment

Packing and ordinary refunds must not claim the same bank transfer inside
the enrolled depot. The scoped SQL stage does **not** install an ordinary
refund trigger or copy historical claims. A separate private enrollment
operation first takes a non-waiting ordinary-writer table lock, validates
the exact expected index and canonical history, seeds only one named active
depot, and installs a trigger whose fixed predicate matches only that depot's
transfer refunds. It still installs relation-wide metadata; neither staging
nor enrollment is approved by a green test. Other depots' transfer writes
do not claim references. Cash and card refunds do not claim bank references.

Run the count-only `verify-scoped-packing-refund-activation.sql` against
disposable fixtures first. Any future production preflight requires separate
approval for one named depot. Missing objects, index or history drift, lock
contention, and partial or unknown installation mean stop rather than retry
blindly or auto-repair. The preflight neither acquires the enrollment lock
nor authorizes any operation.

`scripts/test-packing-refund-claims-race.mjs` uses a disposable PostgreSQL
17 instance to rehearse scope, lock contention, rollback, both writers' race
orders, and older repeatable-read snapshots and prepared plans. The signed
mobile recovery fixture is separate. Neither proves live history or traffic.

### Scoped activation and pause checklist

1. Match the proposed app and staged SQL to the actual deployed artifacts.
   In a disposable replay, verify the registered quote/save/check surface and
   exact Count recovery; check the ordinary flow on the selected depot and a
   second owner. No production flags, data, or writes in this step.
2. Identify a legitimately verified bare-crate opening balance, without
   treating ordinary empties or brewery return pools as bare stock. Require
   dated count history and a recoverable, atomic split before offering new issues.
3. Review account/receipt read access, return recording, refund recording and
   issuance separately. The app can read the exact account and check old sale
   attempts with one selected account setting. New Sales also needs an
   independently matching issuance setting, the exact price version, ready
   original checkout and the enabled database issue gate. Nothing is enabled
   in production by this document.
4. Pause new issues first if rollback is needed; leave the owner's existing
   receipt and order recovery available and handle recorded returns/refunds
   through their own service switches. Do not remove the reference bridge while
   either refund ledger can still write. Reconcile any uncertain action by its
   original request before allowing another attempt. Preserve all receipts and
   stock history; do not use installation as a rollback script.
