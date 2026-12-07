# Complete returned sets that have a different pocket count

Scope: a preparatory checkout rule, not a policy migration or an activation.

As already agreed for NB, a **complete** Star Radler return can settle Goldberg:
post the one actual NB 20-pocket crate and its twenty real bottles, and discharge
the one Goldberg crate and twelve bottles owed. The eight-bottle physical
difference is neither customer debt nor extra credit. At the counter this is a
single complete set. Record a bare crate or loose bottles separately.

The planner accepts only an explicit directional permission and a versioned
depot projection of verified catalogue identifiers. It does not seed or infer
which other NB, International Breweries or Guinness products are compatible.
It does not turn counts from the brewery pool or adjacent partial crates into a
full set. Read-only hosted verification on Dec 7 found the shared reference
classifier installed, both NB-standard/NB-Radler directions in version 1, and
Walnik’s Goldberg 60 cl linked to the 12-pocket NB reference. Walnik also has
the linked 20-pocket Star Radler crate but no selected Radler drink. Incoming
sets must resolve from the shared drink catalogue plus that depot’s verified
physical crate link; do not require adding a Radler selling product or copy one
from another depot. This is a checkout change, not a reason to reinstall the
shared catalogue.

Before wiring the UI, resolve the depot's exact product and crate identities
against the verified shared catalogue, then recheck all inputs under the sale
transaction lock: policy version, approved direction, physical crate
and bottle group, exact-match reservations and remaining debt. Pass actual
received and settled quantities separately to the stock and customer ledgers.
Reject an edit or stale policy snapshot; do not silently add a refundable
deposit, change a recorded sale or call the old shop writer. Test two lines
competing for the same return, retries, rollback, missing mappings and a deposit
refund only when a supported exact return is complete.

The hosted pure classifier was also checked read-only against exact catalogue IDs: 20 Radler → Goldberg and 12 Goldberg → Radler both returned true. Nineteen Radler bottles and nineteen Radler plus an incompatible Goldberg bottle both returned false. This is proof of catalogue rules only, not proof a checkout writes or settles the return.

## Depot projection verified read-only

[The candidate SELECT](./complete-return-set-scope-query.sql) independently
resolves both physical crate IDs from the depot's versioned links, and uses
the installed classifier. On the hosted schema it returned one Radler crate
and 20 Radler bottles received, versus one Goldberg crate and 12 Goldberg
bottles settled. A partial set, incompatible bottle, null bottle, wrong crate,
different depot, and stale version each returned no rows. No rows were
inserted and this query is not a migration.

The existing operational bottle return path requires an active returnable
selling product with the local bottle-type text. Opening bottle stock also
checks for a depot product, and the existing sale trigger validates bottle and
crate return rows against that sale. Walnik does not sell Radler in DepotFlow
today. The returned catalogue ID is therefore not sufficient on its own to
write a bottle stock row. Neither invent a selling product, reuse the Goldberg
key, nor widen the existing rule for arbitrary return rows. The writer needs
a versioned, tenant-scoped receiving identity for the returned catalogue
bottle, plus an explicit persisted allocation from the set to the sale line.
Keep the actual receipt and the smaller settlement separately auditable inside
one transaction. Do not broaden the deposit-refund gate in this PR.

## Owner-visible acceptance

A database-only pass is not checkout acceptance. At this revision the depot
stock page renders crate balances only beside active selling products and does
not select loose empty bottle balances. The signed-in receipt renders empties
from deposit data, so a normal no-deposit swap has no saved swap breakdown.

Run one full Star Radler-to-Goldberg swap in the existing checkout in a
disposable tenant, with Star Radler **not** in that tenant's selling assortment.
Seed unrelated pre-existing crate and bottle stock to make deltas observable.
After committing, lose the response and recover the receipt from the original
checkout. Verify all of the following:

- Current stock visibly shows the **one actual NB 20-pocket crate** and **20
  Star Radler empty bottles** received, including when Radler is absent from
  the selling list. Use a label from the verified catalogue; do not show raw
  keys. Do not render the same empty crate balance once per selling drink.
- The signed-in receipt reads the saved allocation, not today's policy or a
  refundable-deposit calculation. It distinguishes **received: one NB
  20-pocket crate with 20 Star Radler empties** from **settled: one Goldberg
  crate and 12 Goldberg bottles**. No deposit amount, credit or refund is
  invented for the eight-bottle physical difference, and no receipt line is
  duplicated on retry or recovery.
- One original sale and one matching allocation exist; stock and obligation
  deltas are exact and unchanged on re-open. The catalogue picker still has
  no Radler selling product. A second tenant sees none of this tenant's stock
  or saved allocations, even if both depots share the catalogue identity.
- A partial/mismatched return and a failure after staging stock leave the sale,
  stock, obligations, and allocations unchanged. Include the reverse approved
  swap when both sellable package and physical-return mappings exist. Existing
  same-size swaps, exact returns, empty-stock opening counts, and no-return
  receipts remain unchanged.

The signed-in receipt is the acceptance destination. This does not change the
information exposed by a public receipt link or its QR code.
