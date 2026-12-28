# Single-depot checkout switch (review only)

This candidate installs after the integrated checkout stack. It starts with no selected depot and the switch off. Both broad switches must already be off. If either broad switch is later set on, the pilot fails closed. It never widens the old single-shop path or grants an app role access to the switch.

The existing active-depot, active-owner, access and stock checks still apply. The one selected depot can use the existing combined checkout and standalone customer payments only when approved and active. A pause blocks new sales and customer payments; status checks and issued receipts remain available. Returns and earned refunds for prior sales are separate and remain available under their existing checks. Do not use a pause to discard recorded sales, change opening figures, or stop owed refunds.

The write path takes shared row locks on the two broad gates and on the pilot row before accepting any new sale or payment. An administrative pause must wait for in-flight writes rather than interrupt an atomic transaction. The disposable rehearsal confirms a new request sees the pause and can recover an already committed receipt. Confirm waiting behavior with two independent database sessions in hosted staging before relying on it operationally.

## Release holds

- Read-only inspection confirmed Walnik is still in setup. Starting drinks and opening empties are posted; both broad switches remain off. The existing opening-stock guard prevents switching a depot directly from setup to active. This patch does not remove, loosen, or bypass that guard. A specific, audited handoff still needs review and staging verification against posted stock and all outstanding opening exceptions.
- No separate DepotFlow project or preview database branch was visible in the connected Supabase account. Use a disposable hosted environment with synthetic data before any real-phone test. Do not put fixtures in production or another product’s database.
- No production migration, app merge, or pilot activation is implied. Do not open either broad switch to get around any hold.
