# Setup checklist: count before price

This is a single-drink pilot for exact regular Goldberg (the confirmed NB
12-pack), not a bulk onboarding release. The owner selects the drink once.
The next action on the setup checklist is **Count drinks**, then **Count
empties**, then **Set selling price**. The saved-choice page retains its quiet
link back to the checklist and does not make a duplicate primary action.

Counts are written to a private depot-owned opening record before a price
exists. Neither positive counts nor a confirmed zero create operational stock
before pricing. The final pricing operation uses the same request IDs and the
existing atomic stock/count writers. Shared catalogue revision is pinned and
cannot silently reinterpret the figures. This initial pilot has no automated
resolution for a changed physical mapping or an existing local crate: retain
the observation and stop instead of applying it to a guessed crate. Customers,
exchange settlement, and live sales are out of scope.

The hosted enable switch is off by default. Rehearse with disposable data;
review the exact migration sources and current hosted ledger as a separate,
explicit production decision. Integrates the reference SQL from draft #205
with the live #207 screen; do not merge the conflicting #205 draft alongside it.
No existing price, counts, crate definitions, or permissions are rewritten.
Other variants, including Goldberg Black, must not be assumed to match.
