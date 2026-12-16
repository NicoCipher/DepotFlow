# Complete customer returns in purchases

Complete sets entered in a customer return increase a depot's available brewery
balance once. A settlement can clear more than was returned; only the physical
sets entered on the return count as stock. Existing receipts are not rewritten
or automatically backfilled. A prior return already posted through the depot's
return-stock screen stays linked to that same entry.

On Record purchase → Empties, enter the number of complete returned sets the
supplier accepted, if any. The rest uses the exact crate type. For known
International Breweries exchanges, the owner can explicitly send full Trophy
sets for Flying Fish or vice versa; the selected typed stock is deducted without
changing the brewery pool. Same brewery is not enough for an automatic exchange.
Loose-bottle and part-crate empties still use exact matching counts.

The purchase and all deductions commit or roll back together. The existing
durable purchase attempt protects against resubmitting after a lost response.
Cost, stock, and the type of empties used are retained on the saved purchase.

## Release and validation

Review and apply `docs/release-evidence/candidate-brewery-returns-purchases.sql`
only after the deployed stock purchases (#352) and the existing customer intake,
brewery surplus and scoped pilot receiving candidates are verified. The candidate
is outside the historical pinned bundle and does not silently enable any depot.
It changes schema/function definitions only; no existing stock or debt is
adjusted by installing it. Deploy the application update, then enable the
candidate through the normal reviewed release. Prior to its installation, the
existing path remains exact-type only and will not accept pooled inputs.

`scripts/test-owner-stock-disposable.mjs` replays the existing history on a
disposable PostgreSQL 17 engine, then verifies this follow-on: three breweries,
exact and explicitly accepted alternative empties, same-pool multi-line checks,
transactional rollback, customer agreements and physical returns, exact retry,
and cross-depot denial. Existing loose, sale, and refund regressions run first.
