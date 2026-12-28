# Opening review before a depot becomes active

Use the read-only preflight to compare one depot's saved opening receipts with the current ledger. It checks drink quantities, pack sizes and crate selling prices, exact empties, and whether held empties are still represented in the saved receipt. It also reports checked-zero drinks separately. It neither proves today's physical quantities nor changes stock, prices, customer balances, status, or either checkout switch.

The baseline query deliberately does not treat an unlinked bottle, a bare crate without a verified identity, or a full brewery pool as exact stock. If a later audited bare-crate transfer has already occurred, reconcile its immutable transfer receipt separately; the baseline may then report a difference. Never rerun a count to clear that difference. A changed selling price may be legitimate, but requires a fresh review rather than silently reusing an old approval.

Before designing a transition around the existing guard:
- Reconcile any movements since the opening receipts, preserving verified counts. Unlinked empties stay unavailable for swaps until linked to an exact physical identity or expressly held out of checkout with an audit trail. Do not guess based on pocket count or brewery.
- Present the owner a single review of usable stock, exact empties and items held back. Record a new attestation against the actual snapshot. Customer opening balances left for later are unverified, not zero.
- Rehearse status activation separately from sales permission. The existing activation RPC requires an owner review and writes an audit record; the newer posted-stock guard still prevents that route from activating a depot with a starting-stock receipt. Do not remove that guard, apply a raw status update, or turn on either broad checkout switch. A reviewed replacement handoff must preserve owner access, stale review detection and atomic auditing.
- Rehearse on isolated PostgreSQL/Supabase with synthetic data and test on Android before any real cutover.
