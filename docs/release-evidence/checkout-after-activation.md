# Checkout after setup

This is a release candidate, not an automatic migration. Installing it leaves the general rollout off and preserves the current pilot's independent pause. No stock, receipt, customer, payment, or deposit records are backfilled.

## Decision

An active non-legacy depot qualifies after the standard owner-reviewed activation writes its durable activation record. Having an active status alone, an opening draft, or a browser-confirmed checklist is not enough. Use the existing original checkout route and existing stock receiving, payment and sales writers. Their role checks, depot checks and transaction validations still apply. Keep the old broad sales and payment switches off: they still make the scoped writers fail closed.

The new rollout switch is a release control, not a step for depot owners. On release, a qualified owner should not need a second manual switch after activation. Pausing the rollout stops fresh operations for the newly admitted depots and preserves access to recover already-saved requests; it does not pause the existing pilot.

## Release checks still required

- Complete real owner-reviewed activation from the onboarding UI in a disposable environment. The browser acceptance lane follows the real owner activation through Home into the original checkout, then checks the rollout pause. It leaves the sale writer unchanged for its older regression tests. The separate writer fixture uses a synthetic activation record; neither test alone proves the whole two-depot sales flow.
- Run signed-in checkout, customer payment, exact stock receiving and receipt recovery for two independent owners on the standard path, with separate stock and customers. Check that their account balances, Records and stock reflect only their own depot.
- Exercise a rollout pause during a write, a resumed sale submitted once, and rollback to the previous production configuration without changing posted records.
- Verified historical active depots without the standard activation record need separate reconciliation. Do not generate activation records to bypass review. Cost history and account creation are separate from this release.
